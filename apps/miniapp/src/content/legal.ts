import { LEGAL_DOC_IDS, LEGAL_PATHS, type LegalDocId, type SellerDto } from '@istock/shared';
import { PRIVACY_SECTIONS, PRIVACY_TITLE, privacyIntro } from './privacy';
import { TERMS_SECTIONS, TERMS_TITLE, termsIntro } from './terms';

/** Update when the documents or the seller details change. */
export const LEGAL_EDITION = '23 декабря 2026 г.';

export const SELLER_DETAILS = [
  ['Наименование', 'ИНДИВИДУАЛЬНЫЙ ПРЕДПРИНИМАТЕЛЬ МУСАЕВА ПАТИМАТ МАГОМЕДОВНА'],
  ['Юридический адрес ИП', '367032, РОССИЯ, РЕСП ДАГЕСТАН, Г МАХАЧКАЛА, УЛ МАГОМЕТА ГАДЖИЕВА, Д 160, КВ 22'],
  ['ИНН', '056012574193'],
  ['ОГРНИП', '326050000130292'],
  ['Расчётный счёт', '40802810600010033347'],
  ['Банк', 'АО «ТБанк»'],
  ['ИНН банка', '7710140679'],
  ['БИК банка', '044525974'],
  ['Корреспондентский счёт банка', '30101810145250000974'],
  ['Юридический адрес банка', '127287, г. Москва, ул. Хуторская 2-я, д. 38А, стр. 26'],
] as const;

export { LEGAL_PATHS, type LegalDocId };

export const LEGAL_TITLES: Record<LegalDocId, string> = {
  terms: TERMS_TITLE,
  privacy: PRIVACY_TITLE,
};

export interface LegalSection {
  title: string;
  paragraphs: readonly string[];
}

export interface LegalDocument {
  title: string;
  intro: string;
  sections: readonly LegalSection[];
}

/** The seller's name is required in production; this only shows up in development. */
const SELLER_FALLBACK = 'iStockApps';

export function isLegalDocId(value: string | undefined): value is LegalDocId {
  return LEGAL_DOC_IDS.some((id) => id === value);
}

export function legalDocument(id: LegalDocId, seller: SellerDto | null): LegalDocument {
  const sellerName = seller?.name ?? SELLER_FALLBACK;
  if (id === 'terms') return { title: LEGAL_TITLES.terms, intro: termsIntro(sellerName), sections: TERMS_SECTIONS };
  return { title: LEGAL_TITLES.privacy, intro: privacyIntro(sellerName), sections: PRIVACY_SECTIONS };
}
