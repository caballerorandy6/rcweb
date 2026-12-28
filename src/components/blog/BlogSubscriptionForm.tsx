"use client";

import Button from "@/components/ui/Button";
import { Link } from "@/i18n/navigation";
import { useForm, SubmitHandler } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { ErrorMessage } from "@hookform/error-message";
import { buildEmailSchema, type BlogSubscriptionData } from "@/lib/zod";
import { useId, useMemo, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { EnvelopeIcon } from "@heroicons/react/24/outline";
import { subscribeToBlogAction } from "@/actions/subscriptions/subscribeToBlogAction";
import { startContactFormAction } from "@/actions/contacts/startContactFormAction";
import { trackFBLead } from "@/components/tracking/FacebookPixel";
import { trackLinkedInConversion } from "@/lib/linkedin";
import { trackSubmitLeadForm } from "@/lib/analytics";

interface BlogSubscriptionFormProps {
  /** A post shows the form twice: only one of them should be a heading */
  titleAs?: "h2" | "p";
}

const BlogSubscriptionForm = ({ titleAs: Title = "h2" }: BlogSubscriptionFormProps) => {
  const t = useTranslations("BlogSubscribe");
  // The form appears twice in a post: ids must not repeat
  const emailId = useId();
  const schema = useMemo(() => buildEmailSchema(t("invalidEmail")), [t]);
  // The server's signed start time, asked for on the first touch so the
  // server can tell how long the form was open (same check as the contact form)
  const formStart = useRef<Promise<string | undefined> | null>(null);
  const [honeypot, setHoneypot] = useState("");

  const requestFormStart = () =>
    (formStart.current ??= startContactFormAction().catch(() => {
      formStart.current = null; // retried on submit
      return undefined;
    }));
  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
    reset,
  } = useForm<BlogSubscriptionData>({
    resolver: zodResolver(schema),
    defaultValues: {
      email: "",
    },
  });

  const onSubmit: SubmitHandler<BlogSubscriptionData> = async (data) => {
    const toastId = toast.loading(t("toasts.subscribing"));

    try {
      // Without it the server takes the submission for a bot's and drops it
      // while answering "subscribed": a person must see the failure instead
      const formStartToken = await requestFormStart();
      if (!formStartToken) {
        toast.error(t("toasts.failed"), { id: toastId });
        return;
      }

      // The honeypot travels to the server, which decides: an error here
      // would only teach a bot what to fake
      const result = await subscribeToBlogAction(data, formStartToken, honeypot);

      if (result.success) {
        // Track conversions
        trackFBLead();
        trackLinkedInConversion();
        trackSubmitLeadForm(data.email);

        toast.success(result.message, { id: toastId });
        reset();
      } else {
        toast.error(result.message, { id: toastId });
      }
    } catch (error) {
      console.error(error);
      toast.error(t("toasts.failed"), { id: toastId });
    }
  };

  return (
    <div className="w-full max-w-md mx-auto">
      <div className="bg-gray-900/80 border border-gray-700/50 rounded-2xl p-6">
        <div className="flex items-center gap-2 mb-4">
          <EnvelopeIcon className="w-6 h-6 text-gold" />
          <Title className="text-2xl text-white font-iceland">
            {t("title")}
          </Title>
        </div>

        <p className="text-gray-400 text-sm font-inter mb-6">{t("text")}</p>

        <form
          onSubmit={handleSubmit(onSubmit)}
          onFocus={() => void requestFormStart()}
          className="relative space-y-4"
        >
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

          {/* Email Field */}
          <div>
            <label htmlFor={emailId} className="sr-only">
              {t("email")}
            </label>
            <input
              {...register("email")}
              id={emailId}
              type="email"
              autoComplete="email"
              inputMode="email"
              spellCheck={false}
              aria-required="true"
              aria-invalid={errors.email ? true : undefined}
              aria-describedby={errors.email ? `${emailId}-error` : undefined}
              placeholder={t("placeholder")}
              className="w-full p-3 bg-gray-800/80 text-white rounded-xl border border-gray-700/60 focus:outline-hidden focus:border-gold focus:ring-2 focus:ring-gold/20 transition duration-300 font-inter placeholder-gray-400"
            />
            <ErrorMessage
              errors={errors}
              name="email"
              render={({ message }) => (
                <p id={`${emailId}-error`} role="alert" className="text-red-400 text-sm mt-2 font-inter">
                  {message}
                </p>
              )}
            />
          </div>

          {/* Submit Button */}
          <Button type="submit" size="lg" fullWidth disabled={isSubmitting}>
            {isSubmitting ? t("subscribing") : t("subscribe")}
          </Button>

          <p className="text-gray-400 text-xs font-inter text-center">
            {t.rich("consent", {
              link: (chunks) => (
                <Link href="/unsubscribe" className="text-gold hover:text-gold-light transition-colors underline">
                  {chunks}
                </Link>
              ),
            })}
          </p>
        </form>
      </div>
    </div>
  );
};

export default BlogSubscriptionForm;
