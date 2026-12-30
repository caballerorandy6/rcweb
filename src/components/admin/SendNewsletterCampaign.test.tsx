import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

vi.mock("@/actions/campaigns/sendBatchNewsletterAction", () => ({
  createAndSendBatchCampaign: vi.fn(),
  continueBatchCampaign: vi.fn(),
  getAllCampaigns: vi.fn(),
  refreshCampaignDeliveryAction: vi.fn(),
}));

import SendNewsletterCampaign, { CampaignDeliveryResults } from "./SendNewsletterCampaign";
import { COMPANY } from "@/lib/company";
import { CAMPAIGN_DAILY_LIMIT, DAILY_LIMIT, TRANSACTIONAL_RESERVE, campaignBatchCount } from "@/lib/emailQuotaLimits";

const render = (eligibleEmails: number) =>
  renderToStaticMarkup(
    <SendNewsletterCampaign
      initialStats={{
        contacts: { eligible: eligibleEmails, total: eligibleEmails, percentage: 100 },
        emails: { eligible: eligibleEmails, total: eligibleEmails, percentage: 100 },
      }}
      initialCampaigns={[]}
    />
  ).replaceAll("&#x27;", "'");

describe("SendNewsletterCampaign", () => {
  it("says where the test copy really goes", () => {
    const html = render(10);
    expect(html).toContain("Sends one copy to the admin inbox only, never to contacts");
    expect(html).not.toContain("first contact");
  });

  it("says where the replies to a campaign arrive", () => {
    expect(render(10)).toContain(`Replies to a campaign arrive at ${COMPANY.contactEmail}`);
  });

  it("explains the batches with the limits the server applies", () => {
    const eligible = CAMPAIGN_DAILY_LIMIT * 2 + 5;
    const html = render(eligible);

    expect(html).toContain(
      `A campaign can send up to ${CAMPAIGN_DAILY_LIMIT} emails a day: Resend allows ${DAILY_LIMIT}, and ${TRANSACTIONAL_RESERVE} stay free`
    );
    expect(html).toContain(`First batch: up to ${CAMPAIGN_DAILY_LIMIT} emails now`);
    expect(html).toContain(
      `Then at least ${eligible - CAMPAIGN_DAILY_LIMIT} more emails, in ${campaignBatchCount(eligible) - 1} or more daily batches`
    );
    expect(html).toContain("the limit resets at midnight UTC");
    expect(html).not.toContain("24 hours");
    expect(html).not.toContain(`${DAILY_LIMIT} emails sent immediately`);
  });

  it("counts a single extra batch when the campaign is just over one day's limit", () => {
    expect(render(CAMPAIGN_DAILY_LIMIT + 1)).toContain("Then at least 1 more emails, in 1 or more daily batch");
  });

  it("shows the batch notice only when one day's campaign quota is not enough", () => {
    expect(render(CAMPAIGN_DAILY_LIMIT)).not.toContain("Batch Campaign Mode");
    expect(render(CAMPAIGN_DAILY_LIMIT + 1)).toContain("Batch Campaign Mode");
  });
});

describe("CampaignDeliveryResults", () => {
  const campaign = {
    id: "c1",
    name: "News",
    subject: "News",
    createdAt: new Date("2026-12-30T16:00:00Z"),
    emailsSent: 80,
    totalEmails: 427,
    status: "in_progress",
    lastBatchSentAt: new Date("2026-12-30T16:00:00Z"),
  };
  const figure = (html: string, label: string) => html.match(new RegExp(`${label}</dt><dd[^>]*>(\\d+)<`))?.[1];

  it("shows delivered, bounced and spam complaints of a campaign", () => {
    const html = renderToStaticMarkup(
      <CampaignDeliveryResults
        campaign={{
          ...campaign,
          delivery: { awaiting: 1, delivered: 70, bounced: 8, complained: 1, suppressed: 0 },
          deliveryCheckedAt: new Date("2026-12-31T15:00:00Z"),
        }}
      />
    );
    expect(figure(html, "Delivered")).toBe("70");
    expect(figure(html, "Bounced")).toBe("8");
    expect(figure(html, "Spam complaints")).toBe("1");
    expect(figure(html, "Awaiting result")).toBe("1");
    expect(html).toContain("Results checked in Resend on");
    expect(html).not.toContain("Held back by Resend");
  });

  it("says when Resend has not been asked yet", () => {
    const html = renderToStaticMarkup(
      <CampaignDeliveryResults
        campaign={{ ...campaign, delivery: { awaiting: 80, delivered: 0, bounced: 0, complained: 0, suppressed: 0 } }}
      />
    );
    expect(figure(html, "Awaiting result")).toBe("80");
    expect(html).toContain("Results not checked in Resend yet");
  });

  it("shows nothing for a campaign with no emails logged", () => {
    expect(renderToStaticMarkup(<CampaignDeliveryResults campaign={campaign} />)).toBe("");
  });
});
