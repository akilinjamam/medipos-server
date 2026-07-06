/** Single source for the maker's brand (PDF footers etc.) — never hardcode. */
export const COMPANY_NAME = 'Byte Dynamo';
export const PRODUCT_NAME = 'MediPOS';
export const copyrightLine = () => `© ${new Date().getFullYear()} ${COMPANY_NAME}`;
/** Document byline for non-white-label tenants, e.g. "MediPOS — © 2026 Byte Dynamo". */
export const pdfByline = () => `${PRODUCT_NAME} — ${copyrightLine()}`;
