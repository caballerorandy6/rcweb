import { ADMIN_LOGIN_ROUTE } from "@/config/adminRoutes";

// What a form does when the browser sends it by itself: the visitor pressed
// the button before React started, or JavaScript is off or broken. Without a
// `method` that is a GET, which writes every field in the address (password
// included) and so in the history and the logs. With these props it is a POST
// to a route that reads nothing and answers with the page the visitor was on,
// at a notice that says the form did not go through (<NotSentNotice>).
//
// Once React runs, `onSubmit` prevents the native submission and none of this
// is used.

export const NOT_SENT_ROUTE = "/api/form-not-sent";

/** Also what useId() returns, for a form that appears twice on a page */
const FORM_NAME = /^[\w-]{1,64}$/;

/** id of the notice of a form, the fragment the visitor comes back to */
export const notSentAnchor = (form: string) => `${form}-not-sent`;

/** Spread on the <form>, next to its `onSubmit` */
export function notSentFormProps(form: string) {
  return { method: "post", action: `${NOT_SENT_ROUTE}?form=${form}` } as const;
}

/** Where the route sends the visitor: always a path of this site */
export function notSentLocation({
  form,
  referer,
  host,
}: {
  form: string | null;
  referer: string | null;
  host: string | null;
}): string {
  const fragment = form && FORM_NAME.test(form) ? `#${notSentAnchor(form)}` : "";
  // Without the query: an address saved before this existed may carry a password
  if (form === "login") return `${ADMIN_LOGIN_ROUTE}${fragment}`;
  return `${samePagePath(referer, host)}${fragment}`;
}

function samePagePath(referer: string | null, host: string | null): string {
  if (!referer || !URL.canParse(referer)) return "/";
  const url = new URL(referer);
  if (url.host !== host) return "/";
  // "//other.site" would be another site
  return url.pathname.replace(/^\/+/, "/") + url.search;
}
