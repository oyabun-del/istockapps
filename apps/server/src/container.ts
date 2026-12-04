import { fileURLToPath } from 'node:url';
import { DIGITAL_PAYMENT_METHOD, type AppDto, type PriceRules } from '@istock/shared';
import { PrismaClient } from '@prisma/client';
import { GrammyError } from 'grammy';
import type { TelegramAdapters } from './bot/bot.js';
import { channelUrl, deliveryLimitsOf, installiosPriceOf, sellerOf, supportUrl, type Env } from './config/env.js';
import type { AppDeps } from './http/app.js';
import type { Logger } from './lib/logger.js';
import { initDataSecret } from './lib/telegram-init-data.js';
import type { CatalogProvider } from './providers/catalog/catalog-provider.js';
import { InstalliosCatalogProvider } from './providers/catalog/installios-catalog-provider.js';
import { MockCatalogProvider } from './providers/catalog/mock-catalog-provider.js';
import type { DeliveryProvider } from './providers/delivery/delivery-provider.js';
import { MockDeliveryProvider } from './providers/delivery/mock-delivery-provider.js';
import { FazerCards, redemptionCodes } from './providers/fazercards.js';
import { WataStars } from './providers/wata-stars.js';
import { WataStore } from './services/wata-store.js';
import { InstalliosClient } from './providers/installios/installios-client.js';
import { InstalliosDeliveryProvider } from './providers/installios/installios-delivery-provider.js';
import { MockPaymentProvider } from './providers/payment/mock-payment-provider.js';
import { CispayProvider } from './providers/payment/cispay-provider.js';
import type { PaymentGateway } from './providers/payment/payment-provider.js';
import { PaymentRouter, type PaymentRoute } from './providers/payment/payment-router.js';
import { PlategaProvider } from './providers/payment/platega-provider.js';
import { createPrismaRepositories } from './repositories/prisma/prisma-repositories.js';
import { PrismaAdminGrants } from './repositories/prisma/admin-grants.js';
import { PrismaAdminOrders } from './repositories/prisma/admin-orders.js';
import { PrismaAdminPrices } from './repositories/prisma/admin-prices.js';
import { PrismaDigitalJobs } from './repositories/prisma/digital-jobs.js';
import type { Repositories } from './repositories/repositories.js';
import { BroadcastRunner } from './services/broadcast-runner.js';
import { AdminAccess } from './services/admin-access.js';
import { appPrice, fazerMarkup, Pricing } from './services/admin-pricing.js';
import { createAdminPricing } from './services/admin-pricing-api.js';
import { BroadcastService } from './services/broadcast-service.js';
import { ChannelInfoService } from './services/channel-info-service.js';
import { CheckoutGate } from './services/checkout-gate.js';
import { DailyReportScheduler } from './services/daily-report-scheduler.js';
import { DeliveryService } from './services/delivery-service.js';
import { DigitalFulfillment } from './services/digital-fulfillment.js';
import { DigitalShop } from './services/digital-shop.js';
import { NotificationService } from './services/notification-service.js';
import { OrderService } from './services/order-service.js';
import { PartnerAdminService } from './services/partner-admin-service.js';
import { PaymentReconciler } from './services/payment-reconciler.js';
import { SalesStatsService } from './services/sales-stats-service.js';
import { ShopAdminService } from './services/shop-admin-service.js';
import { SubscriptionService } from './services/subscription-service.js';

const MINIAPP_DIST = fileURLToPath(new URL('../../miniapp/dist', import.meta.url));
const ADMIN_DIST = fileURLToPath(new URL('../../admin/dist', import.meta.url));

export interface Container {
  db: PrismaClient;
  repos: Repositories;
  appDeps: AppDeps;
  adminAccess?: AdminAccess;
  subscription: SubscriptionService;
  /** null when the shop runs on mock catalog and delivery. */
  partnerAdmin: PartnerAdminService | null;
  broadcasts: BroadcastService;
  /** /payments and /promo in the bot. */
  shopAdmin: ShopAdminService;
  /** /stats in the bot. */
  salesStats: SalesStatsService;
  /** Background jobs: start after the server listens, stop (and let the current step finish) on shutdown. */
  background: { start(): void; stop(): Promise<void> };
}

interface Supply {
  catalog: CatalogProvider;
  delivery: DeliveryProvider;
  installiosCatalog: InstalliosCatalogProvider | null;
  partnerAdmin: PartnerAdminService | null;
}

/** Catalog and delivery always come from the same source (checked in env). */
function createSupply(env: Env, logger: Logger): Supply {
  if (env.DELIVERY_PROVIDER !== 'installios' || !env.INSTALLIOS_API_KEY) {
    return {
      catalog: new MockCatalogProvider(),
      delivery: new MockDeliveryProvider(),
      installiosCatalog: null,
      partnerAdmin: null,
    };
  }
  const client = new InstalliosClient({ apiBase: env.INSTALLIOS_API_BASE, apiKey: env.INSTALLIOS_API_KEY, logger });
  const catalog = new InstalliosCatalogProvider({
    client,
    priceOf: installiosPriceOf(env),
    categoryOverrides: env.INSTALLIOS_CATEGORIES,
    logger,
  });
  return {
    catalog,
    delivery: new InstalliosDeliveryProvider(client),
    installiosCatalog: catalog,
    partnerAdmin: new PartnerAdminService({ client, catalog }),
  };
}

interface Payments {
  payments: PaymentGateway;
  webhooks: PaymentRoute[];
  mockPayments?: MockPaymentProvider;
}

function createPayments(env: Env, logger: Logger): Payments {
  if (env.PAYMENT_PROVIDER === 'mock') {
    const mockPayments = new MockPaymentProvider(env.PUBLIC_URL);
    // Mock payments settle through the dev page; the callback url only answers 401, as before.
    return { payments: mockPayments, webhooks: [{ name: 'platega', methods: ['SBP'], provider: mockPayments }], mockPayments };
  }
  const routes: PaymentRoute[] = [];
  if (env.PAYMENT_PROVIDER === 'platega' && env.PLATEGA_MERCHANT_ID && env.PLATEGA_SECRET) {
    routes.push({
      name: 'platega',
      methods: ['SBP'],
      provider: new PlategaProvider({
        apiUrl: env.PLATEGA_API_URL,
        merchantId: env.PLATEGA_MERCHANT_ID,
        secret: env.PLATEGA_SECRET,
      }),
    });
  }
  if (env.CISPAY_SHOP_ID && env.CISPAY_API_KEY) {
    routes.push({
      name: 'cispay',
      // Old card invoices still need status checks and webhooks.
      methods: [DIGITAL_PAYMENT_METHOD, 'CARD'],
      provider: new CispayProvider({ apiUrl: env.CISPAY_API_URL, shopId: env.CISPAY_SHOP_ID, apiKey: env.CISPAY_API_KEY }),
    });
  }
  return { payments: new PaymentRouter(routes, logger), webhooks: routes };
}

export function createContainer(env: Env, telegram: TelegramAdapters, logger: Logger): Container {
  const db = new PrismaClient();
  const repos = createPrismaRepositories(db);
  const { catalog, delivery, installiosCatalog, partnerAdmin } = createSupply(env, logger);
  const defaults: PriceRules = { 'fazer.default': env.FAZERCARDS_MARKUP_BPS, 'wata.markup': env.WATA_STARS_MARKUP_BPS };
  if (env.INSTALLIOS_DEFAULT_PRICE_RUB !== undefined) defaults['install.default'] = Math.round(env.INSTALLIOS_DEFAULT_PRICE_RUB * 100);
  for (const [id, price] of Object.entries(env.INSTALLIOS_PRICES)) defaults['install.app.' + id] = Math.round(price * 100);
  for (const [category, markup] of Object.entries(env.FAZERCARDS_CATEGORY_MARKUP_BPS)) defaults['fazer.category.' + category] = markup;
  const pricing = new Pricing(new PrismaAdminPrices(db), defaults);
  const priceApps = installiosCatalog ? async (apps: AppDto[]) => {
    const { rules } = await pricing.current();
    return apps.map((app) => ({ ...app, priceKopecks: appPrice(rules, app.id) ?? app.priceKopecks }));
  } : undefined;
  const storefrontCatalog: CatalogProvider = priceApps ? {
    listCategories: () => catalog.listCategories(),
    listApps: async (query) => priceApps(await catalog.listApps(query)),
    getApp: async (id) => {
      const app = await catalog.getApp(id);
      return app ? (await priceApps([app]))[0]! : null;
    },
  } : catalog;
  const grants = new PrismaAdminGrants(db);
  const adminOrders = new PrismaAdminOrders(db);
  const adminAccess = env.ADMIN_WEB_ENABLED && env.ADMIN_IDS.length && telegram.api
    ? new AdminAccess(grants, env.ADMIN_IDS, env.PUBLIC_URL) : undefined;
  const { payments, webhooks, mockPayments } = createPayments(env, logger);
  const telegramApi = telegram.api;
  const starsRate = env.TELEGRAM_STARS_KOPECKS_PER_STAR;
  const starsEnabled = Boolean(telegramApi && starsRate);

  const notifications = new NotificationService({
    sender: telegram.sender,
    adminIds: env.ADMIN_IDS,
    webAppUrl: env.WEBAPP_URL,
    logger,
    instruction: telegram.instruction,
  });
  const fazer = env.FAZERCARDS_API_KEY ? new FazerCards(env.FAZERCARDS_API_KEY) : null;
  const digitalShop = fazer && env.FAZERCARDS_RETAIL_RUB_PER_USD
    ? new DigitalShop(fazer, env.FAZERCARDS_RETAIL_RUB_PER_USD,
      async (category) => fazerMarkup((await pricing.current()).rules, category),
      env.FAZERCARDS_PRODUCTS.filter((kind) => kind !== 'stars'), logger)
    : undefined;
  const fulfillment = fazer && new DigitalFulfillment(new PrismaDigitalJobs(db), fazer, (id) => {
    logger.warn({ orderId: id }, 'FazerCards order requires manual review');
    void notifications.notifyAdmins(`Заказ #${id}: выдача FazerCards требует ручной проверки.`).catch(() => {
      logger.warn({ orderId: id }, 'Failed to notify admins about FazerCards order');
    });
  });
  const digitalReconciler = fulfillment && new PaymentReconciler({
    orders: { reconcilePayments: () => fulfillment.reconcile() }, logger, intervalMs: 15_000,
  });
  const subscription = new SubscriptionService({
    channel: env.REQUIRED_CHANNEL,
    isRequired: env.REQUIRE_CHANNEL_SUBSCRIPTION,
    fetchMember: telegram.fetchMember,
    logger,
  });
  // Fake payments must not hand out real Install-IOS apps to anyone without a promo code.
  const isPaymentFake = !starsEnabled && env.PAYMENT_PROVIDER === 'mock' && env.DELIVERY_PROVIDER === 'installios';
  const checkout = new CheckoutGate({ repos, isOpenModeAllowed: !isPaymentFake });
  const wataApi = env.WATA_ACCESS_TOKEN ? new WataStars(env.WATA_ACCESS_TOKEN,
    async () => (await pricing.current()).rules['wata.markup'] ?? 0) : null;
  const wata = wataApi ? {
    api: wataApi, publicUrl: env.PUBLIC_URL,
    store: new WataStore(db.wataStarsOrder, wataApi, () => checkout.authorize(undefined),
      (message) => notifications.notifyAdmins(message), env.PUBLIC_URL, logger),
  } : undefined;
  const wataReconciler = wata && new PaymentReconciler({
    orders: { reconcilePayments: () => wata.store.reconcile() }, logger, intervalMs: 5_000,
  });
  const orders = new OrderService({
    repos,
    catalog,
    priceApps,
    payments,
    notifications,
    checkout,
    logger,
    // Providers take both redirect urls, so without a bot username the Mini App itself is the way back.
    returnUrl: (order) =>
      env.BOT_USERNAME ? `https://t.me/${env.BOT_USERNAME}?start=${order.id}` : `${env.WEBAPP_URL}#/orders/${order.id}`,
    // Mock payments are all test ones: with the mock provider chosen, they are the only payments there are.
    acceptSandboxPayments: env.PAYMENT_PROVIDER === 'mock',
    stars: telegramApi && starsRate ? {
      kopecksPerStar: starsRate,
      createInvoice: (order, payload) => telegramApi.createInvoiceLink(
        'Заказ iStockApps', order.items.map((item) => item.appName).join(', ').slice(0, 255),
        payload, '', 'XTR', [{ label: 'Заказ', amount: order.amountStars! }],
      ),
      refund: async (userId, chargeId) => {
        try {
          await telegramApi.refundStarPayment(userId, chargeId);
        } catch (error) {
          if (!(error instanceof GrammyError && error.description.includes('CHARGE_ALREADY_REFUNDED'))) throw error;
        }
      },
    } : undefined,
  });

  const appDeps: AppDeps = {
    wata,
    botToken: initDataSecret(env.BOT_TOKEN),
    trustProxyHops: env.TRUST_PROXY_HOPS,
    devUserId: env.DEV_USER_ID,
    allowedOrigin: new URL(env.WEBAPP_URL).origin,
    links: { channelUrl: channelUrl(env), supportUrl: supportUrl(env) },
    seller: sellerOf(env),
    channel: new ChannelInfoService({ channel: env.REQUIRED_CHANNEL, fetchChannel: telegram.fetchChannel, logger }),
    repos,
    catalog: storefrontCatalog,
    paymentWebhooks: webhooks,
    mockPayments,
    orders,
    checkout,
    deliveryLimits: deliveryLimitsOf(env),
    digital: fazer ? {
      shop: digitalShop,
      readCodes: async (ref) => {
        const order = await fazer.status(ref);
        return order.id === ref && order.status === 'completed' ? redemptionCodes(order) : [];
      },
    } : undefined,
    delivery: new DeliveryService({
      repos, delivery, notifications, logger, expectedLimits: deliveryLimitsOf(env),
      allowSandboxStarsDelivery: env.DELIVERY_PROVIDER === 'mock',
      reportIssue: installiosCatalog ? adminOrders.recordDeliveryIssue.bind(adminOrders) : undefined,
    }),
    subscription,
    miniappDir: env.SERVE_MINIAPP ? MINIAPP_DIST : null,
    admin: adminAccess ? {
      origin: new URL(env.PUBLIC_URL).origin, auth: adminAccess, orders: adminOrders,
      pricing: createAdminPricing(pricing, installiosCatalog, wataApi, {
        fazerRubPerUsd: digitalShop ? env.FAZERCARDS_RETAIL_RUB_PER_USD ?? null : null, kopecksPerStar: starsRate ?? null,
      }),
    } : undefined,
    adminDir: adminAccess ? ADMIN_DIST : null,
  };

  const broadcastRunner = new BroadcastRunner({
    broadcasts: repos.broadcasts,
    users: repos.users,
    telegram: telegram.broadcast,
    logger,
    ratePerSecond: env.BROADCAST_RATE_PER_SEC,
  });
  const broadcasts = new BroadcastService({
    broadcasts: repos.broadcasts,
    users: repos.users,
    telegram: telegram.broadcast,
    runner: broadcastRunner,
    webAppUrl: env.WEBAPP_URL,
    logger,
  });

  const paymentReconciler = new PaymentReconciler({ orders, logger });

  const shopAdmin = new ShopAdminService({
    checkout,
    repos,
    notifyAdmins: (html, exceptId) => notifications.notifyAdmins(html, { exceptId }),
  });
  const salesStats = new SalesStatsService({ stats: repos.stats, checkout, timeZone: env.STATS_TIME_ZONE });
  const dailyReport = new DailyReportScheduler({
    stats: salesStats,
    settings: repos.settings,
    notifyAdmins: (html) => notifications.notifyAdmins(html),
    timeZone: env.STATS_TIME_ZONE,
    reportAt: env.DAILY_REPORT_TIME,
    logger,
  });

  const background = {
    start: () => {
      if (adminAccess) void grants.purge(new Date()).catch(() => logger.warn({}, 'Admin session cleanup failed'));
      installiosCatalog?.start();
      broadcastRunner.start();
      paymentReconciler.start();
      digitalReconciler?.start();
      wataReconciler?.start();
      dailyReport.start();
    },
    stop: async () => {
      installiosCatalog?.stop();
      broadcastRunner.stop();
      paymentReconciler.stop();
      digitalReconciler?.stop();
      wataReconciler?.stop();
      dailyReport.stop();
      await Promise.all([broadcastRunner.idle(), paymentReconciler.idle(), digitalReconciler?.idle(), wataReconciler?.idle(), dailyReport.idle()]);
    },
  };

  return { db, repos, appDeps, adminAccess, subscription, partnerAdmin, broadcasts, shopAdmin, salesStats, background };
}
