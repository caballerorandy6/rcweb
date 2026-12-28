/**
 * Datos legales y de contacto de la empresa.
 * Única fuente de verdad para teléfono, correos y dirección postal.
 *
 * La dirección postal es la casa de Randy: NO se muestra en la web, las
 * políticas legales ni las facturas. Solo va donde la ley la exige
 * (CAN-SPAM: pie de cada correo comercial). Usa COMPANY_POSTAL_ADDRESS
 * únicamente en plantillas de marketing.
 */
/**
 * The business runs on Houston time. Dates shown to customers and to the
 * admin (invoices, emails, pages) use this zone, never the server's: Vercel
 * runs in UTC, where an evening payment already belongs to the next day.
 */
export const BUSINESS_TIME_ZONE = "America/Chicago";

export const COMPANY = {
  name: "RC Web Solutions LLC",
  /** Solo para el pie de correos comerciales (CAN-SPAM). */
  address: "6403 Bazel Brook Dr",
  city: "Missouri City",
  state: "TX",
  zip: "77489",
  country: "USA",
  email: "admin@rcweb.dev",
  contactEmail: "contactus@rcweb.dev",
  phone: "+1 (346) 375-7534",
  phoneDisplay: "(346) 375-7534",
  phoneHref: "tel:+13463757534",
  /** Personal WhatsApp line (not the Twilio number) */
  whatsappNumber: "+1 (832) 546-5983",
  whatsappHref:
    "https://wa.me/18325465983?text=Hi%20Randy%2C%20I%27m%20interested%20in%20discussing%20a%20web%20project",
  website: "www.rcweb.dev",
  url: "https://www.rcweb.dev",
} as const;

/**
 * Dirección postal completa, exigida por CAN-SPAM en correos comerciales.
 * No usarla en páginas públicas, políticas ni facturas.
 */
export const COMPANY_POSTAL_ADDRESS = `${COMPANY.address}, ${COMPANY.city}, ${COMPANY.state} ${COMPANY.zip}`;

/**
 * Fecha de la última revisión de Privacy, Terms y Refund (content/legal).
 * Cambiarla aquí actualiza las tres páginas en los dos idiomas (la fecha se
 * formatea en el idioma de la página) y la versión que se guarda con cada
 * aceptación.
 */
export const LEGAL_LAST_UPDATED = {
  /** Se guarda en TermsAcceptance.termsVersion y se muestra formateada */
  version: "2026-12-28",
} as const;

/**
 * Zelle on the website is switched off (decided 2026-12-28): a customer can no
 * longer choose it on the quote page, and the quote email, llms.txt, the
 * structured data and the legal pages do not mention it. A deposit or balance
 * that arrives by Zelle is recorded by the admin from the panel ("Deposit
 * received" on a quote, "Record payment" on a project).
 *
 * `contact` is where customers would send the transfer. While it is null
 * `isZelleAvailable()` is false and `requestZellePaymentAction()` refuses
 * the request; that code stays so the option can come back by filling it
 * with the phone number or email enrolled in Zelle (and restoring the texts).
 */
export const ZELLE_PAYMENT: { recipient: string; contact: string | null } = {
  recipient: COMPANY.name,
  contact: null,
};

/**
 * Cities in the Google Business Profile service area (set 2026-11-30). Keep
 * this list and the profile in step: llms.txt reads it.
 */
export const SERVICE_AREA_CITIES = [
  "Houston",
  "Missouri City",
  "Sugar Land",
  "Pearland",
  "Katy",
  "The Woodlands",
  "Stafford",
  "Richmond",
  "Pasadena",
  "Bellaire",
  "Cypress",
  "Spring",
  "Friendswood",
  "League City",
] as const;

export const isZelleAvailable = () => ZELLE_PAYMENT.contact !== null;
