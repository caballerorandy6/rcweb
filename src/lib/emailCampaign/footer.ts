import type { Locale } from "@/i18n/routing";
import { COMPANY, COMPANY_POSTAL_ADDRESS } from "@/lib/company";
import { withUnsubscribeLink } from "@/lib/unsubscribe";

/**
 * A campaign's final HTML for one recipient. Whatever the admin wrote or
 * whichever template was used, the email leaves with the recipient's own
 * unsubscribe link and with who sends it and the company's postal address
 * (CAN-SPAM). A campaign that already prints the address keeps its own footer.
 */
export function withCampaignFooter(html: string, email: string, locale: Locale = "en"): string {
  const withLink = withUnsubscribeLink(html, email, locale);
  if (withLink.includes(COMPANY_POSTAL_ADDRESS)) return withLink;
  const sender = `<p style="margin:24px 0;text-align:center;font-size:12px;color:#666">${COMPANY.name}<br />${COMPANY_POSTAL_ADDRESS}</p>`;
  const end = withLink.lastIndexOf("</body>");
  return end === -1 ? withLink + sender : withLink.slice(0, end) + sender + withLink.slice(end);
}
