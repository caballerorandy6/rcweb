import { formatDateTime } from "@/lib/utils";
import { CAMPAIGN_DAILY_LIMIT, canSendNextCampaignBatch } from "@/lib/emailQuotaLimits";
import { nextAutomaticBatch } from "@/lib/emailCampaign/schedule";
import {
  BOUNCE_RATE_LIMIT,
  bounceRate,
  deliveryTotal,
  formatRate,
  type DeliveryCounts,
} from "@/lib/emailCampaign/deliveryRules";

export interface Campaign {
  id: string;
  name: string;
  subject: string;
  createdAt: Date;
  emailsSent: number;
  totalEmails: number;
  status: string;
  lastBatchSentAt: Date | null;
  /** Its daily batches go out on their own; off while it is paused */
  autoSend: boolean;
  pauseReason?: "manual" | "bounces" | null;
  pausedAt?: Date | null;
  /** Its last batch bounced over the limit and nobody has accepted it yet */
  bouncesOverLimit?: boolean;
  /** It goes on to its end however many emails bounce; off, it pauses over the limit */
  sendDespiteBounces?: boolean;
  /** Last time the daily run could not send its batch, and why */
  skippedAt?: Date | null;
  skipReason?: string | null;
  /** How the campaign's emails ended, as of the last check with Resend */
  delivery?: DeliveryCounts;
  /** The same for its last batch only */
  lastBatch?: DeliveryCounts;
  deliveryCheckedAt?: Date | null;
}

export type CampaignNotice = {
  campaignId: string;
  success: boolean;
  message: string;
  needsBounceConfirmation?: boolean;
};

const isOpen = (campaign: Campaign) => campaign.status === "in_progress" || campaign.status === "sending";
export const isActiveCampaign = (campaign: Campaign) => isOpen(campaign) && campaign.autoSend;

/** Delivered, bounced and spam complaints of a campaign, as Resend reported them */
export function CampaignDeliveryResults({ campaign }: { campaign: Campaign }) {
  const delivery = campaign.delivery;
  if (!delivery || deliveryTotal(delivery) === 0) return null;
  const figures = [
    { label: "Delivered", value: delivery.delivered, className: "text-green-400" },
    { label: "Bounced", value: delivery.bounced, className: delivery.bounced > 0 ? "text-red-400" : "text-gray-300" },
    {
      label: "Spam complaints",
      value: delivery.complained,
      className: delivery.complained > 0 ? "text-red-400" : "text-gray-300",
    },
    { label: "Awaiting result", value: delivery.awaiting, className: "text-gray-300" },
    ...(delivery.suppressed > 0
      ? [{ label: "Held back by Resend", value: delivery.suppressed, className: "text-gray-300" }]
      : []),
  ];
  return (
    <div className="mb-3">
      <dl className="grid grid-cols-2 sm:grid-cols-4 gap-2">
        {figures.map((figure) => (
          <div key={figure.label} className="rounded-lg bg-gray-900/60 px-3 py-2">
            <dt className="text-xs text-gray-400">{figure.label}</dt>
            <dd className={`text-lg font-semibold tabular-nums ${figure.className}`}>{figure.value}</dd>
          </div>
        ))}
      </dl>
      <p className="mt-2 text-xs text-gray-400">
        {campaign.deliveryCheckedAt
          ? `Results checked in Resend on ${formatDateTime(campaign.deliveryCheckedAt)}`
          : "Results not checked in Resend yet"}
      </p>
    </div>
  );
}

/** Why a paused campaign is paused, in one or two sentences */
function pauseText(campaign: Campaign): string {
  const { lastBatch } = campaign;
  if (campaign.bouncesOverLimit && lastBatch) {
    return `Paused because of bounces: ${lastBatch.bounced} of the ${deliveryTotal(lastBatch)} emails in the last batch bounced (${formatRate(bounceRate(lastBatch))}; the limit is ${formatRate(BOUNCE_RATE_LIMIT)}). Those addresses are already excluded. Nothing goes out until you resume it, and then it keeps sending even if more bounce.`;
  }
  const since = campaign.pausedAt ? ` on ${formatDateTime(campaign.pausedAt)}` : "";
  if (campaign.pauseReason === "manual") return `You paused this campaign${since}. Nothing goes out until you resume it.`;
  return `Paused${since}. Nothing goes out until you resume it.`;
}

const SECONDARY_BUTTON =
  "px-4 py-2 border border-gray-500 text-gray-200 rounded-lg font-semibold hover:bg-gray-700/50 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white disabled:opacity-50 disabled:cursor-not-allowed";

interface CampaignCardProps {
  campaign: Campaign;
  /** An older campaign is active: it takes the day's emails first */
  waitsForOlder: boolean;
  /** What the last action on this campaign answered */
  notice: CampaignNotice | null;
  loading: boolean;
  onSendNow: () => void;
  onPause: () => void;
  onResume: (confirmHighBounceRate: boolean) => void;
  onSendDespiteBounces: (on: boolean) => void;
  onDismissNotice: () => void;
}

/** A campaign of the history: its state, its figures and, until it ends, when it goes on */
export default function CampaignCard({
  campaign,
  waitsForOlder,
  notice,
  loading,
  onSendNow,
  onPause,
  onResume,
  onSendDespiteBounces,
  onDismissNotice,
}: CampaignCardProps) {
  const isCompleted = campaign.status === "completed";
  const isActive = isActiveCampaign(campaign);
  const isPaused = isOpen(campaign) && !campaign.autoSend;
  const pending = Math.max(0, campaign.totalEmails - campaign.emailsSent);
  const progress = campaign.totalEmails > 0 ? Math.round((campaign.emailsSent / campaign.totalEmails) * 100) : 0;

  const now = new Date();
  const lastBatchSentAt = campaign.lastBatchSentAt ? new Date(campaign.lastBatchSentAt) : null;
  const skippedAt = campaign.skippedAt ? new Date(campaign.skippedAt) : null;
  const keepsSending = campaign.sendDespiteBounces === true;
  const limit = formatRate(BOUNCE_RATE_LIMIT);
  const askingToConfirm = isPaused && notice?.needsBounceConfirmation === true;

  const [label, badge] = isCompleted
    ? ["COMPLETED", "bg-green-900/50 text-green-400"]
    : isPaused
      ? ["PAUSED", "bg-amber-900/50 text-amber-300"]
      : isActive
        ? [campaign.status === "sending" ? "SENDING" : "ACTIVE", "bg-blue-900/50 text-blue-400"]
        : [campaign.status.toUpperCase(), "bg-gray-700 text-gray-300"];

  return (
    <div className="p-4 bg-gray-800/30 rounded-lg border border-gray-700">
      <div className="flex justify-between items-start gap-3 mb-3">
        <div className="flex-1 min-w-0">
          <h4 className="text-white font-semibold font-inter break-words">{campaign.subject}</h4>
          <p className="text-sm text-gray-400 mt-1">Created: {formatDateTime(campaign.createdAt)}</p>
        </div>
        <span className={`px-3 py-1 rounded-full text-xs font-semibold ${badge}`}>{label}</span>
      </div>

      <div className="mb-3">
        <div className="flex flex-wrap justify-between gap-x-4 text-sm mb-1">
          <span className="text-gray-300 tabular-nums">
            {isOpen(campaign) ? `${campaign.emailsSent} sent, ${pending} to go` : `${campaign.emailsSent} sent`}
          </span>
          <span className="text-white font-semibold tabular-nums">
            {`${campaign.emailsSent} / ${campaign.totalEmails} (${progress}%)`}
          </span>
        </div>
        <div className="w-full bg-gray-700 rounded-full h-2">
          <div
            className={`h-2 rounded-full transition-all ${isCompleted ? "bg-green-500" : "bg-gold"}`}
            style={{ width: `${progress}%` }}
          ></div>
        </div>
      </div>

      <CampaignDeliveryResults campaign={campaign} />

      {isActive && campaign.skipReason && skippedAt ? (
        <p className="mb-3 p-3 rounded-lg text-sm bg-amber-900/20 border border-amber-500/30 text-amber-200">
          {`The batch of ${formatDateTime(skippedAt)} did not go out. ${campaign.skipReason}`}
        </p>
      ) : null}

      {isActive ? (
        <div className="mb-3 p-3 rounded-lg text-sm bg-gray-700/30 text-gray-300">
          <p>
            {"Next batch: around "}
            <span className="text-white font-semibold">
              {formatDateTime(nextAutomaticBatch({ lastBatchSentAt, skippedAt }, now))}
            </span>
            {" (Houston time)"}
          </p>
          <p className="mt-1 text-xs text-gray-400">
            {`Goes out on its own, one batch a day of up to ${CAMPAIGN_DAILY_LIMIT} emails. It may start up to an hour later.${waitsForOlder ? " An older campaign is active and goes first, so this one may wait longer." : ""}`}
          </p>
        </div>
      ) : null}

      {isPaused && !askingToConfirm ? (
        <p
          className={`mb-3 p-3 rounded-lg text-sm border ${
            campaign.bouncesOverLimit
              ? "bg-red-900/20 border-red-500/30 text-red-300"
              : "bg-amber-900/20 border-amber-500/30 text-amber-200"
          }`}
        >
          {pauseText(campaign)}
        </p>
      ) : null}

      {/* Paused by bounces, resuming it is the decision: no second control */}
      {isOpen(campaign) && !(isPaused && campaign.bouncesOverLimit) ? (
        <div className="mb-3 p-3 rounded-lg text-sm bg-gray-700/30 text-gray-300">
          <p>
            {"If many emails bounce: "}
            <span className="text-white font-semibold">
              {keepsSending ? "keeps sending until it ends" : `pauses above ${limit}`}
            </span>
          </p>
          <label className="mt-2 flex items-start gap-3 cursor-pointer has-disabled:cursor-not-allowed has-disabled:opacity-50">
            <input
              type="checkbox"
              checked={keepsSending}
              disabled={loading}
              onChange={(e) => onSendDespiteBounces(e.target.checked)}
              aria-describedby={`bounces-${campaign.id}`}
              className="mt-0.5 size-4 shrink-0 accent-gold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
            />
            {`Keep sending even if more than ${limit} of a batch bounces`}
          </label>
          <p id={`bounces-${campaign.id}`} className="mt-1 text-xs text-gray-400">
            Bounced addresses never get another campaign, with this on or off.
          </p>
        </div>
      ) : null}

      {notice ? (
        <div
          role={notice.success ? "status" : "alert"}
          className={`mb-3 p-3 rounded-lg text-sm ${
            notice.success
              ? "bg-green-900/20 border border-green-500/30 text-green-300"
              : "bg-red-900/20 border border-red-500/30 text-red-300"
          }`}
        >
          <p>{notice.message}</p>
          {askingToConfirm ? (
            <div className="mt-3 flex flex-wrap gap-3">
              <button
                onClick={() => onResume(true)}
                disabled={loading}
                className="px-4 py-2 bg-red-600 hover:bg-red-500 text-white rounded-lg font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {loading ? "Resuming…" : "Resume and keep sending"}
              </button>
              <button onClick={onDismissNotice} disabled={loading} className={SECONDARY_BUTTON}>
                Keep it paused
              </button>
            </div>
          ) : null}
        </div>
      ) : null}

      {isActive ? (
        <div className="flex flex-wrap gap-3">
          <button onClick={onPause} disabled={loading} className={SECONDARY_BUTTON}>
            Pause campaign
          </button>
          {canSendNextCampaignBatch(lastBatchSentAt, now) ? (
            <button onClick={onSendNow} disabled={loading} className={SECONDARY_BUTTON}>
              Send today&apos;s batch now
            </button>
          ) : null}
        </div>
      ) : null}

      {isPaused && !askingToConfirm ? (
        <button
          onClick={() => onResume(false)}
          disabled={loading}
          className="px-4 py-2 bg-gold hover:bg-gold/90 text-black rounded-lg font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white disabled:opacity-50 disabled:cursor-not-allowed"
        >
          Resume campaign
        </button>
      ) : null}

      {isCompleted ? (
        <div className="mt-3 text-center text-sm text-green-400 py-2 bg-green-900/20 rounded-lg">
          ✓ Campaign completed successfully
        </div>
      ) : null}
    </div>
  );
}
