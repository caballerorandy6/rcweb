"use client";

import { useRCWebStore } from "@/store/rcweb-store";
import Button from "@/components/ui/Button";
import { useEffect, useMemo, useTransition, useRef, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { useForm, SubmitHandler } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { ErrorMessage } from "@hookform/error-message";
import { buildFormSchema, type FormData } from "@/lib/zod";
import { toast } from "sonner";
import { createContactAction } from "@/actions/contacts/createContactAction";
import { startContactFormAction } from "@/actions/contacts/startContactFormAction";
import { trackContactFormSubmit, trackSubmitLeadForm } from "@/lib/analytics";
import { trackFBLead } from "@/components/tracking/FacebookPixel";
import { trackLinkedInConversion } from "@/lib/linkedin";
import { getStoredUTMParams } from "@/hooks/useUTMParams";
import { getRecaptchaToken, loadRecaptcha } from "@/lib/recaptcha";
import { useRouter } from "@/i18n/navigation";
import { ChevronDownIcon, PaperAirplaneIcon } from "@heroicons/react/24/outline";
import { isOfferId, type OfferId } from "@/lib/offerIds";
import { CONTACT_CHANNELS } from "@/lib/contactChannel";
import { COMPANY } from "@/lib/company";
import NotSentNotice from "@/components/forms/NotSentNotice";
import { notSentFormProps } from "@/lib/forms/notSent";

export type ServiceOption = { id: OfferId; title: string };

interface DialogFormProps {
  /** Offers for the "What do you need?" select (id + title only) */
  serviceOptions: ServiceOption[];
  /**
   * Preselect the offer from ?service=<id> ("Get a Quote" buttons). Read
   * after mount so the form is still in the prerendered HTML; anything that
   * is not a catalogue id is ignored.
   */
  serviceFromUrl?: boolean;
  /** Where the form lives: stored as Contact.source and sent to analytics */
  source?: "contact_form" | "schedule_page";
  /** Optional: by default closes the "Let's contact" dialog in the store */
  closeModal?: () => void;
}

const fieldClasses =
  "w-full p-4 bg-gray-800/80 text-white rounded-xl border border-gray-700/60 focus:outline-hidden focus:border-gold focus:ring-2 focus:ring-gold/20 transition duration-300 font-inter hover:bg-gray-800";

const DialogForm = ({
  serviceOptions,
  serviceFromUrl = false,
  source = "contact_form",
  closeModal: closeModalProp,
}: DialogFormProps) => {
  const setOpenLetsContactDialog = useRCWebStore(
    (state) => state.setOpenLetsContactDialog
  );
  const closeModal = closeModalProp ?? (() => setOpenLetsContactDialog(false));
  const router = useRouter();
  const t = useTranslations("Forms.contact");
  const v = useTranslations("Forms.validation");
  const tForms = useTranslations("Forms");
  const locale = useLocale();
  // Validation messages in the visitor's language
  const schema = useMemo(
    () =>
      buildFormSchema({
        nameShort: v("nameShort"),
        emailInvalid: v("emailInvalid"),
        phoneInvalid: v("phoneInvalid"),
        messageLong: v("messageLong"),
        messageShort: v("messageShort"),
      }),
    [v]
  );
  const [isPending, startTransition] = useTransition();
  // The server's signed start time, asked for on the first touch so the
  // server can tell how long the form was open (not on every page view)
  const formStart = useRef<Promise<string | undefined> | null>(null);
  const [honeypot, setHoneypot] = useState("");

  const requestFormStart = () =>
    (formStart.current ??= startContactFormAction().catch(() => {
      formStart.current = null; // retried on submit
      return undefined;
    }));

  // Precarga reCAPTCHA en la primera interacción para que el envío sea rápido
  const handleFormInteraction = () => {
    void requestFormStart();
    loadRecaptcha().catch(() => {
      // Si falla aquí, se reintenta al enviar
    });
  };

  const {
    register,
    handleSubmit,
    formState: { errors },
    reset,
    setValue,
  } = useForm<FormData>({
    resolver: zodResolver(schema),
    defaultValues: {
      name: "",
      email: "",
      phone: "",
      message: "",
      marketingConsent: false,
      smsConsent: false,
      service: "",
      preferredChannel: "call",
    },
  });

  // "Get a Quote" buttons arrive with ?service=<id>; the form itself stays in
  // the prerendered HTML and the select is set once mounted
  useEffect(() => {
    if (!serviceFromUrl) return;
    const requested = new URLSearchParams(window.location.search).get("service");
    if (isOfferId(requested)) setValue("service", requested);
  }, [serviceFromUrl, setValue]);

  const onSubmit: SubmitHandler<FormData> = async (data) => {
    // The honeypot and the form's start time travel to the server, which
    // decides: a visible error here would only teach a bot what to fake.

    // reCAPTCHA v3 (el servidor exige el token)
    let recaptchaToken = "";
    let formStartToken: string | undefined;
    try {
      [recaptchaToken, formStartToken] = await Promise.all([
        getRecaptchaToken("submit_contact_form"),
        requestFormStart(),
      ]);
    } catch (error) {
      console.error("reCAPTCHA error:", error);
      toast.error(t("toasts.recaptcha"));
      return;
    }

    // Without it the server takes the submission for a bot's and drops it
    // while answering "sent": a person must see the failure instead
    if (!formStartToken) {
      toast.error(t("toasts.bot"));
      return;
    }

    const toastId = toast.loading(t("toasts.sending"));

    // Get UTM params from session storage
    const utmData = getStoredUTMParams();

    try {
      startTransition(async () => {
        const contact = await createContactAction(
          data,
          recaptchaToken,
          formStartToken,
          source,
          utmData || undefined,
          honeypot
        );

        if (contact.success) {
          // Track successful contact form submission
          trackContactFormSubmit(
            source === "schedule_page" ? "schedule_page" : "homepage_dialog"
          );

          // Track Google Ads conversion with Enhanced Conversions
          trackSubmitLeadForm(data.email, data.phone);

          // Track Facebook Lead conversion
          trackFBLead();

          // Track LinkedIn Lead conversion
          trackLinkedInConversion();

          toast.success(t("toasts.sent"), { id: toastId });
          reset();
          closeModal();

          // Redirect to thank-you page
          router.push("/thank-you");
        } else {
          const errorMessages = Object.values(contact.errors)
            .flat()
            .join(" • ");
          toast.error(errorMessages || contact.message || t("toasts.failed"), {
            id: toastId,
          });
          console.error(contact.errors);
        }
      });
    } catch (error) {
      console.error(error);
      toast.error(t("toasts.bot"), { id: toastId });
    }
  };

  return (
    <>
      <div className="relative">
        <form
          {...notSentFormProps("contact-form")}
          onSubmit={(event) => handleSubmit(onSubmit)(event)}
          onFocus={handleFormInteraction}
          className="relative space-y-6 bg-linear-to-br from-gray-900/95 to-gray-800/95 p-8 rounded-2xl shadow-2xl border border-gray-700/50 hover:border-gold/30 transition duration-500"
        >
          <div className="absolute top-0 left-0 w-20 h-20 bg-gold/10 rounded-full blur-2xl"></div>
          <div className="absolute bottom-0 right-0 w-16 h-16 bg-purple-500/10 rounded-full blur-2xl"></div>

          <div className="relative">
            <h2 className="text-4xl md:text-5xl text-gold  text-center font-iceland tracking-wide">
              {t("title")}
            </h2>
            <div className="w-24 h-1 bg-linear-to-r from-transparent via-gold to-transparent mx-auto mt-4 rounded-full"></div>
          </div>

          <NotSentNotice form={"contact-form"}>{tForms("notSent", { email: COMPANY.contactEmail })}</NotSentNotice>

          {/* Honeypot field - hidden from users, visible to bots */}
          <input
            type="text"
            name="address_confirm"
            value={honeypot}
            onChange={(e) => setHoneypot(e.target.value)}
            autoComplete="new-password"
            tabIndex={-1}
            className="absolute left-[-9999px] opacity-0 h-0 w-0 pointer-events-none"
            aria-hidden="true"
          />

          {/** Name Field */}
          <div className="group">
            <div className="relative">
              <label htmlFor="name" className="sr-only">
                {t("name")}
              </label>
              <input
                {...register("name")}
                autoComplete="name"
                aria-required="true"
                aria-invalid={errors.name ? true : undefined}
                aria-describedby={errors.name ? "name-error" : undefined}
                type="text"
                id="name"
                className="w-full p-4 bg-gray-800/80 text-white rounded-xl border border-gray-700/60 focus:outline-hidden focus:border-gold focus:ring-2 focus:ring-gold/20 transition duration-300 font-inter placeholder-gray-400 hover:bg-gray-800 peer"
                placeholder={t("placeholders.name")}
              />
              <div className="absolute inset-0 rounded-xl bg-linear-to-r from-gold/0 via-gold/5 to-gold/0 opacity-0 group-hover:opacity-100 transition-opacity duration-300 pointer-events-none"></div>
            </div>
            <ErrorMessage
              errors={errors}
              name="name"
              render={({ message }) => (
                <p id="name-error" role="alert" className="text-red-400 text-sm mt-2 font-inter flex items-center">
                  <span className="w-1 h-1 bg-red-400 rounded-full mr-2"></span>
                  {message}
                </p>
              )}
            />
          </div>

          {/** Email Field */}
          <div className="group">
            <div className="relative">
              <label htmlFor="email" className="sr-only">
                {t("email")}
              </label>
              <input
                {...register("email")}
                autoComplete="email"
                inputMode="email"
                spellCheck={false}
                aria-required="true"
                aria-invalid={errors.email ? true : undefined}
                aria-describedby={errors.email ? "email-error" : undefined}
                type="email"
                id="email"
                className="w-full p-4 bg-gray-800/80 text-white rounded-xl border border-gray-700/60 focus:outline-hidden focus:border-gold focus:ring-2 focus:ring-gold/20 transition duration-300 font-inter placeholder-gray-400 hover:bg-gray-800 peer"
                placeholder={t("placeholders.email")}
              />
              <div className="absolute inset-0 rounded-xl bg-linear-to-r from-gold/0 via-gold/5 to-gold/0 opacity-0 group-hover:opacity-100 transition-opacity duration-300 pointer-events-none"></div>
            </div>
            <ErrorMessage
              errors={errors}
              name="email"
              render={({ message }) => (
                <p id="email-error" role="alert" className="text-red-400 text-sm mt-2 font-inter flex items-center">
                  <span className="w-1 h-1 bg-red-400 rounded-full mr-2"></span>
                  {message}
                </p>
              )}
            />
          </div>

          {/** Phone Field */}
          <div className="group">
            <div className="relative">
              <label htmlFor="phone" className="sr-only">
                {t("phone")}
              </label>
              <input
                {...register("phone")}
                autoComplete="tel"
                inputMode="tel"
                aria-required="true"
                aria-invalid={errors.phone ? true : undefined}
                aria-describedby={errors.phone ? "phone-error" : undefined}
                type="tel"
                id="phone"
                className="w-full p-4 bg-gray-800/80 text-white rounded-xl border border-gray-700/60 focus:outline-hidden focus:border-gold focus:ring-2 focus:ring-gold/20 transition duration-300 font-inter placeholder-gray-400 hover:bg-gray-800 peer"
                placeholder={t("placeholders.phone")}
              />
              <div className="absolute inset-0 rounded-xl bg-linear-to-r from-gold/0 via-gold/5 to-gold/0 opacity-0 group-hover:opacity-100 transition-opacity duration-300 pointer-events-none"></div>
            </div>
            <ErrorMessage
              errors={errors}
              name="phone"
              render={({ message }) => (
                <p id="phone-error" role="alert" className="text-red-400 text-sm mt-2 font-inter flex items-center">
                  <span className="w-1 h-1 bg-red-400 rounded-full mr-2"></span>
                  {message}
                </p>
              )}
            />
          </div>

          {/** Service Field */}
          <div className="group">
            <label
              htmlFor="service"
              className="block text-sm text-gray-300 font-inter mb-2"
            >
              {t("service")}
            </label>
            <div className="relative">
              <select
                {...register("service")}
                id="service"
                className={`${fieldClasses} appearance-none pr-12`}
              >
                <option value="">{t("notSure")}</option>
                {serviceOptions.map((option) => (
                  <option key={option.id} value={option.id}>
                    {option.title}
                  </option>
                ))}
              </select>
              <ChevronDownIcon
                className="pointer-events-none absolute right-4 top-1/2 h-5 w-5 -translate-y-1/2 text-gray-400"
                aria-hidden="true"
              />
            </div>
          </div>

          {/** Preferred Channel Field */}
          <fieldset className="group">
            <legend className="block text-sm text-gray-300 font-inter mb-2">
              {t("channel")}
            </legend>
            <div className="grid grid-cols-3 gap-2">
              {CONTACT_CHANNELS.map((channel) => (
                <label
                  key={channel}
                  className="flex items-center justify-center gap-2 p-3 rounded-xl border border-gray-700/60 bg-gray-800/80 text-sm text-gray-300 font-inter cursor-pointer transition duration-200 hover:bg-gray-800 has-checked:border-gold has-checked:text-gold has-checked:bg-gold/10 has-focus-visible:ring-2 has-focus-visible:ring-gold/40"
                >
                  <input
                    {...register("preferredChannel")}
                    type="radio"
                    value={channel}
                    className="sr-only"
                  />
                  {t(`channels.${channel}`)}
                </label>
              ))}
            </div>
          </fieldset>

          {/** Message Field */}
          <div className="group">
            <div className="relative">
              <label htmlFor="message" className="sr-only">
                {t("message")}
              </label>
              <textarea
                {...register("message")}
                aria-invalid={errors.message ? true : undefined}
                aria-describedby={errors.message ? "message-error" : undefined}
                id="message"
                className="w-full p-4 bg-gray-800/80 text-white rounded-xl border border-gray-700/60 focus:outline-hidden focus:border-gold focus:ring-2 focus:ring-gold/20 transition duration-300 font-inter placeholder-gray-400 hover:bg-gray-800 peer resize-none"
                placeholder={t("placeholders.message")}
                rows={5}
              />
              <div className="absolute inset-0 rounded-xl bg-linear-to-r from-gold/0 via-gold/5 to-gold/0 opacity-0 group-hover:opacity-100 transition-opacity duration-300 pointer-events-none"></div>
            </div>
            <ErrorMessage
              errors={errors}
              name="message"
              render={({ message }) => (
                <p id="message-error" role="alert" className="text-red-400 text-sm mt-2 font-inter flex items-center">
                  <span className="w-1 h-1 bg-red-400 rounded-full mr-2"></span>
                  {message}
                </p>
              )}
            />
          </div>

          {/** Consent: email and SMS are separate permissions, both optional */}
          <div className="space-y-2">
            {(
              [
                ["marketingConsent", "emailConsent", "emailConsentNote"],
                ["smsConsent", "smsConsent", "smsConsentNote"],
              ] as const
            ).map(([field, label, note]) => (
              <div
                key={field}
                className="relative flex items-start gap-3 p-3 rounded-lg transition duration-200 hover:bg-gray-800/30"
              >
                <input
                  {...register(field)}
                  id={field}
                  type="checkbox"
                  aria-describedby={`${field}-note`}
                  className="relative z-10 mt-1 h-5 w-5 shrink-0 accent-gold cursor-pointer rounded-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold"
                />
                <div className="flex-1 font-inter">
                  {/* The label covers the whole block: a tap on the note counts too */}
                  <label
                    htmlFor={field}
                    className="text-sm text-gray-300 leading-relaxed cursor-pointer after:absolute after:inset-0"
                  >
                    {t(label)}
                  </label>
                  <p id={`${field}-note`} className="mt-1 text-xs text-gray-400 leading-relaxed">
                    {t(note)}
                  </p>
                </div>
              </div>
            ))}
          </div>

          {/** Submit Button */}
          <div className="pt-2">
            <Button type="submit" size="lg" fullWidth disabled={isPending}>
              {isPending ? t("sending") : t("send")}
              <PaperAirplaneIcon
                className="w-5 h-5 transition-transform duration-300 group-hover:translate-x-1"
                aria-hidden="true"
              />
            </Button>

            {/* reCAPTCHA disclosure (required when hiding badge) */}
            <div className="flex justify-center mt-3">
              <p className="text-white/50 font-inter text-xs text-center leading-relaxed max-w-md">
                {t.rich("recaptcha", {
                  privacy: (chunks) => (
                    <a
                      href={`https://policies.google.com/privacy?hl=${locale}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-gold/80 hover:text-gold transition-colors underline"
                    >
                      {chunks}
                    </a>
                  ),
                  terms: (chunks) => (
                    <a
                      href={`https://policies.google.com/terms?hl=${locale}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-gold/80 hover:text-gold transition-colors underline"
                    >
                      {chunks}
                    </a>
                  ),
                })}
              </p>
            </div>
          </div>
        </form>
      </div>
    </>
  );
};

export default DialogForm;
