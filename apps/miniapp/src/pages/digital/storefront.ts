import type { DigitalCatalogDto } from '@istock/shared';
import appleCard from '../../assets/storefront/app-store-itunes-card.png';
import playStationLogo from '../../assets/storefront/playstation-store.png';
import pubgMobileLogo from '../../assets/storefront/pubg-mobile.png';
import steamLogo from '../../assets/storefront/steam.svg';
import telegramLogo from '../../assets/storefront/telegram.svg';

const CARD_SECTIONS = [
  { id: 'app-store', prefix: 'app_store_', label: 'App Store & iTunes', description: 'Подарочные карты Apple', art: appleCard, icon: 'apps' },
  { id: 'playstation', prefix: 'playstation_', label: 'PlayStation', description: 'Карты PlayStation Store', art: playStationLogo, icon: 'sports_esports' },
  { id: 'roblox', prefix: 'roblox_', label: 'Roblox', description: 'Карты Robux', art: undefined, icon: 'sports_esports' },
  { id: 'pubg', prefix: 'pubg_', label: 'PUBG', description: 'Коды активации', art: pubgMobileLogo, icon: 'sports_esports' },
] as const;
const SERVICE_SECTIONS = [
  { id: 'steam-topup', label: 'Пополнение Steam', description: 'На баланс аккаунта по логину', mode: 'topup', art: steamLogo, icon: 'credit_card' },
  { id: 'steam-gift', label: 'Игры Steam', description: 'Отправка игры подарком', mode: 'gift', art: steamLogo, icon: 'sports_esports' },
  { id: 'telegram-stars', label: 'Telegram Stars', description: 'Зачисление по имени пользователя', mode: 'stars', art: telegramLogo, icon: 'auto_awesome' },
] as const;

export function storefrontSections(catalog: DigitalCatalogDto | undefined) {
  const kinds = catalog?.enabled ? catalog.kinds : [];
  const services = SERVICE_SECTIONS.filter(({ mode }) => kinds.includes(mode))
    .map((section) => ({ ...section, categories: [] }));
  const cards = kinds.includes('card') ? CARD_SECTIONS.flatMap((section) => {
    const categories = catalog?.categories.filter(({ id }) => id.startsWith(section.prefix)) ?? [];
    return categories.length ? [{ ...section, mode: 'card' as const, categories }] : [];
  }) : [];
  return { services, cards };
}
