"use client";

import Button from "@/components/ui/Button";
import { useMemo, useState } from "react";
import { useTranslations } from "next-intl";
import { COMPANY } from "@/lib/company";
import { useForm, SubmitHandler } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { ErrorMessage } from "@hookform/error-message";
import { toast } from "sonner";
import { sendPortalLinkAction } from "@/actions/subscriptions/sendPortalLinkAction";
import { buildEmailSchema, type ManageSubscriptionData } from "@/lib/zod";
import { CheckCircleIcon, ExclamationTriangleIcon } from "@heroicons/react/24/outline";
import NotSentNotice from "@/components/forms/NotSentNotice";
import { notSentFormProps } from "@/lib/forms/notSent";

const LINK_ERRORS = ["expired-link", "portal-unavailable"] as const;
type LinkError = (typeof LINK_ERRORS)[number];

interface ManageSubscriptionProps {
  /** `error` query param set by /manage-subscription/[token] */
  error?: string;
}

export default function ManageSubscription({ error }: ManageSubscriptionProps) {
  const t = useTranslations("ManageSubscription");
  const tForms = useTranslations("Forms");
  const [isSuccess, setIsSuccess] = useState(false);
  const linkError =
    error && (LINK_ERRORS as readonly string[]).includes(error)
      ? t(`errors.${error as LinkError}`)
      : undefined;
  const schema = useMemo(() => buildEmailSchema(t("invalidEmail")), [t]);

  const {
    register,
    handleSubmit,
    reset,
    formState: { errors, isSubmitting },
  } = useForm<ManageSubscriptionData>({
    resolver: zodResolver(schema),
    defaultValues: {
      email: "",
    },
  });

  const onSubmit: SubmitHandler<ManageSubscriptionData> = async (data) => {
    const toastId = toast.loading(t("toasts.sending"));

    const result = await sendPortalLinkAction(data.email);

    if (result.success) {
      toast.success(t("toasts.sent"), { id: toastId });
      setIsSuccess(true);
      reset();
    } else if (!result.success) {
      toast.error(result.error || t("toasts.failed"), { id: toastId });
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center bg-gray-900 px-4 py-8">
      <div className="w-full max-w-md">
        <div className="relative">
          <div className="absolute inset-0 bg-linear-to-br from-gold/5 via-transparent to-purple-500/5 rounded-2xl blur-xl"></div>

          <div className="relative space-y-6 bg-linear-to-br from-gray-900/95 to-gray-800/95 p-8 rounded-2xl shadow-2xl border border-gray-700/50 hover:border-gold/30 transition-all duration-500">
            <div className="absolute top-0 left-0 w-20 h-20 bg-gold/10 rounded-full blur-2xl"></div>
            <div className="absolute bottom-0 right-0 w-16 h-16 bg-purple-500/10 rounded-full blur-2xl"></div>

            {/* Header */}
            <div className="relative">
              <h1 className="text-4xl md:text-5xl text-gold text-center font-iceland tracking-wide">
                {t("title")}
              </h1>
              <div className="w-24 h-1 bg-linear-to-r from-transparent via-gold to-transparent mx-auto mt-4 rounded-full"></div>
              <p className="text-center text-gray-400 text-sm mt-4 font-inter">
                {t("subtitle")}
              </p>
            </div>

            {linkError && !isSuccess ? (
              <div
                role="alert"
                className="relative flex items-start gap-3 rounded-xl border border-amber-500/30 bg-amber-500/10 p-4 text-sm font-inter text-amber-100"
              >
                <ExclamationTriangleIcon className="w-5 h-5 shrink-0 text-amber-400" aria-hidden="true" />
                <p>{linkError}</p>
              </div>
            ) : null}

            {isSuccess ? (
              /* Success State */
              <div className="relative text-center py-8">
                <div className="inline-flex items-center justify-center w-16 h-16 rounded-full bg-green-500/20 mb-6">
                  <CheckCircleIcon className="w-8 h-8 text-green-400" />
                </div>
                <h2 className="text-2xl font-iceland text-white mb-4">
                  {t("success.title")}
                </h2>
                <p className="text-gray-400 font-inter mb-6">{t("success.text")}</p>
                <button
                  onClick={() => setIsSuccess(false)}
                  className="text-gold hover:text-yellow-400 font-inter font-medium transition-colors"
                >
                  {t("success.another")}
                </button>
              </div>
            ) : (
              /* Form */
              <form
                {...notSentFormProps("manage-subscription")}
                onSubmit={handleSubmit(onSubmit)}
                className="relative space-y-6"
              >
                <NotSentNotice form={"manage-subscription"}>{tForms("notSent", { email: COMPANY.contactEmail })}</NotSentNotice>
                {/* Email Field */}
                <div className="group">
                  <div className="relative">
                    <input
                      {...register("email")}
                      type="email"
                      id="email"
                      className="w-full p-4 bg-gray-800/80 text-white rounded-xl border border-gray-700/60 focus:outline-hidden focus:border-gold focus:ring-2 focus:ring-gold/20 transition-all duration-300 font-inter placeholder-gray-400 hover:bg-gray-800 peer"
                      placeholder={t("placeholder")}
                      autoComplete="email"
                    />
                    <div className="absolute inset-0 rounded-xl bg-linear-to-r from-gold/0 via-gold/5 to-gold/0 opacity-0 group-hover:opacity-100 transition-opacity duration-300 pointer-events-none"></div>
                  </div>
                  <ErrorMessage
                    errors={errors}
                    name="email"
                    render={({ message }) => (
                      <p className="text-red-400 text-sm mt-2 font-inter animate-pulse flex items-center">
                        <span className="w-1 h-1 bg-red-400 rounded-full mr-2"></span>
                        {message}
                      </p>
                    )}
                  />
                </div>

                {/* Submit Button */}
                <div className="pt-2">
                  <Button type="submit" size="lg" fullWidth disabled={isSubmitting}>
                    {isSubmitting ? t("sending") : t("send")}
                    {!isSubmitting && (
                      <svg
                        className="w-5 h-5 transform group-hover:translate-x-1 transition-transform duration-300"
                        fill="none"
                        stroke="currentColor"
                        viewBox="0 0 24 24"
                        aria-hidden="true"
                      >
                        <path
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          strokeWidth={2}
                          d="M3 8l7.89 5.26a2 2 0 002.22 0L21 8M5 19h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v10a2 2 0 002 2z"
                        />
                      </svg>
                    )}
                  </Button>
                </div>
              </form>
            )}

            {/* Help Text */}
            <div className="relative pt-6 border-t border-gray-700/50">
              <h2 className="text-sm font-medium font-inter text-gray-300 mb-3">
                {t("helpTitle")}
              </h2>
              <ul className="space-y-2 text-sm text-gray-400 font-inter">
                {(t.raw("help") as string[]).map((item) => (
                  <li key={item} className="flex items-start gap-2">
                    <span className="text-gold mt-0.5">•</span>
                    {item}
                  </li>
                ))}
              </ul>
            </div>

            {/* Footer */}
            <div className="relative text-center">
              <p className="text-gray-400 text-xs font-inter">
                {t("needHelp")}{" "}
                <a href={`mailto:${COMPANY.contactEmail}`} className="text-gold hover:text-yellow-400 transition-colors">
                  {t("support")}
                </a>
              </p>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
