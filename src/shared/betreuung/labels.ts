import type { AccountKind, AssetKind, ContactKind, FilingKind, Land, Relationship } from './common.ts';
import type { Category } from './categories.ts';

/** Names of the values in common.ts and categories.ts. The court papers print the German ones; the web catalog (common.ts) offers both. */
interface Labels<K extends string> { de: Record<K, string>; en: Record<K, string> }

export const FILING_LABEL: Labels<FilingKind> = {
  de: { inventory: 'Vermögensverzeichnis', initial_report: 'Anfangsbericht', annual_report: 'Jahresbericht', account: 'Rechnungslegung', overview: 'Vermögensübersicht', final_report: 'Schlussbericht', final_account: 'Schlussrechnung', end_notice: 'Schlussmitteilung' },
  en: { inventory: 'List of assets (Vermögensverzeichnis)', initial_report: 'First report (Anfangsbericht)', annual_report: 'Yearly report (Jahresbericht)', account: 'Yearly account (Rechnungslegung)', overview: 'Overview of assets (Vermögensübersicht)', final_report: 'Final report (Schlussbericht)', final_account: 'Final account (Schlussrechnung)', end_notice: 'Closing notice (Schlussmitteilung)' },
};

export const ACCOUNT_KIND_LABEL: Labels<AccountKind> = {
  de: { current: 'Girokonto', savings: 'Sparkonto oder Sparbuch', fixed_deposit: 'Festgeld', cash: 'Barkasse', care_home: 'Barbetragskonto der Einrichtung', other: 'Anderes Konto' },
  en: { current: 'Current account', savings: 'Savings account or savings book', fixed_deposit: 'Fixed-term deposit', cash: 'Cash box', care_home: 'Pocket money account at the care home', other: 'Other account' },
};

export const RELATIONSHIP_LABEL: Labels<Relationship> = {
  de: { parent: 'Mutter oder Vater', child: 'Tochter oder Sohn', grandparent: 'Großmutter, Großvater oder noch eine Generation davor', grandchild: 'Enkelin, Enkel oder noch eine Generation danach', sibling: 'Schwester oder Bruder', spouse: 'Ehefrau oder Ehemann', registered_partner: 'eingetragene Lebenspartnerin oder eingetragener Lebenspartner', other_family: 'andere Familie, zum Beispiel Nichte, Neffe, Schwiegertochter', personal_bond: 'befreundet, benachbart oder auf andere Weise verbunden', none: 'keine persönliche Verbindung' },
  en: { parent: 'mother or father', child: 'daughter or son', grandparent: 'grandparent or a generation further up', grandchild: 'grandchild or a generation further down', sibling: 'sister or brother', spouse: 'wife or husband', registered_partner: 'registered partner', other_family: 'other family, such as niece, nephew or daughter-in-law', personal_bond: 'friend, neighbour or another personal bond', none: 'no personal bond' },
};

export const ASSET_KIND_LABEL: Labels<AssetKind> = {
  de: { securities: 'Wertpapiere und Fonds', life_insurance: 'Lebensversicherung', coop_share: 'Genossenschaftsanteile', deposit: 'Mietkaution und andere Kautionen', funeral_provision: 'Bestattungsvorsorge', claim: 'Forderungen gegen andere', real_estate: 'Grundstück, Haus oder Wohnung', business: 'Betrieb oder Beteiligung', household: 'Hausrat', valuables: 'Schmuck, Kunst und Sammlungen', vehicle: 'Fahrzeug', equipment: 'Geräte, Vorräte und Vieh', estate_share: 'Anteil an Erbengemeinschaft oder GbR', inheritance_claim: 'Erbe, Pflichtteil oder Vermächtnis', foreign: 'Vermögen im Ausland', other: 'Sonstiges Vermögen', secured_debt: 'Schulden auf Grundstücken', other_debt: 'Andere Schulden' },
  en: { securities: 'Securities and funds', life_insurance: 'Life insurance', coop_share: 'Co-operative shares', deposit: 'Rent deposit and other deposits', funeral_provision: 'Funeral provision', claim: 'Money owed by others', real_estate: 'Land, house or flat', business: 'Business or company share', household: 'Household goods', valuables: 'Jewellery, art and collections', vehicle: 'Vehicle', equipment: 'Equipment, stock and livestock', estate_share: 'Share in a community of heirs or partnership', inheritance_claim: 'Inheritance, compulsory share or legacy', foreign: 'Assets abroad', other: 'Other assets', secured_debt: 'Debts secured on land', other_debt: 'Other debts' },
};

export const CONTACT_KIND_LABEL: Labels<ContactKind> = {
  de: { visit: 'Besuch', outing: 'Gemeinsamer Weg oder Ausflug', phone: 'Telefonat', video: 'Videoanruf', letter: 'Brief oder Nachricht', other: 'Anderer Kontakt' },
  en: { visit: 'Visit', outing: 'Errand or outing together', phone: 'Phone call', video: 'Video call', letter: 'Letter or message', other: 'Other contact' },
};

export const LAND_LABEL: Record<Land, string> = {
  BW: 'Baden-Württemberg', BY: 'Bayern', BE: 'Berlin', BB: 'Brandenburg', HB: 'Bremen', HH: 'Hamburg', HE: 'Hessen', MV: 'Mecklenburg-Vorpommern', NI: 'Niedersachsen', NW: 'Nordrhein-Westfalen', RP: 'Rheinland-Pfalz', SL: 'Saarland', SN: 'Sachsen', ST: 'Sachsen-Anhalt', SH: 'Schleswig-Holstein', TH: 'Thüringen',
};

export const CATEGORY_LABEL: Labels<Category> = {
  de: {
    pension: 'Rente und Pension', wages: 'Lohn und Lohnersatz', benefits: 'Sozialleistungen', care_benefits: 'Pflegeleistungen', interest: 'Zinsen und Erträge', rent_received: 'Miete und Pacht', refunds: 'Erstattungen', other_income: 'Sonstige Einnahmen',
    care: 'Heim und Pflege', housing: 'Miete und Wohnen', utilities: 'Energie, Telefon, Rundfunk', living: 'Lebensunterhalt', pocket_money: 'Taschengeld und Bargeld an die Person', health: 'Gesundheit', insurance: 'Versicherungen', leisure: 'Freizeit und Persönliches', debts: 'Schulden und Raten', fees: 'Steuern, Gebühren, Gericht', allowance: 'Aufwandspauschale der Betreuung', other_expense: 'Sonstige Ausgaben',
    transfer: 'Umbuchung zwischen eigenen Konten',
  },
  en: {
    pension: 'Pension', wages: 'Wages and wage replacement', benefits: 'Social benefits', care_benefits: 'Care benefits', interest: 'Interest and returns', rent_received: 'Rent received', refunds: 'Refunds', other_income: 'Other income',
    care: 'Care home and care', housing: 'Rent and housing', utilities: 'Energy, phone, broadcasting', living: 'Living costs', pocket_money: 'Pocket money and cash for the person', health: 'Health', insurance: 'Insurance', leisure: 'Leisure and personal', debts: 'Debts and instalments', fees: 'Taxes, fees, court', allowance: "Guardian's allowance (Aufwandspauschale)", other_expense: 'Other expenses',
    transfer: 'Transfer between own accounts',
  },
};
