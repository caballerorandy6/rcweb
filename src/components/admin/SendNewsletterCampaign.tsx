"use client";

import { useState } from "react";
import { formatDateTime } from "@/lib/utils";
import Image from "next/image";
import { COMPANY, COMPANY_POSTAL_ADDRESS } from "@/lib/company";
import {
  CAMPAIGN_DAILY_LIMIT,
  DAILY_LIMIT,
  TRANSACTIONAL_RESERVE,
  campaignBatchCount,
  canSendNextCampaignBatch,
  nextQuotaReset,
} from "@/lib/emailQuotaLimits";
import { siteConfig } from "@/config/site";
import {
  createAndSendBatchCampaign,
  continueBatchCampaign,
  getAllCampaigns,
  refreshCampaignDeliveryAction,
} from "@/actions/campaigns/sendBatchNewsletterAction";
import {
  BOUNCE_RATE_LIMIT,
  bounceRate,
  deliveryTotal,
  formatRate,
  isOverBounceLimit,
  type DeliveryCounts,
} from "@/lib/emailCampaign/deliveryRules";

interface Stats {
  contacts: {
    eligible: number;
    total: number;
    percentage: number;
  };
  emails: {
    eligible: number;
    total: number;
    percentage: number;
  };
}

interface Campaign {
  id: string;
  name: string;
  subject: string;
  createdAt: Date;
  emailsSent: number;
  totalEmails: number;
  status: string;
  lastBatchSentAt: Date | null;
  /** How the campaign's emails ended, as of the last check with Resend */
  delivery?: DeliveryCounts;
  /** The same for its last batch only */
  lastBatch?: DeliveryCounts;
  deliveryCheckedAt?: Date | null;
}

type CampaignNotice = { campaignId: string; success: boolean; message: string; needsBounceConfirmation?: boolean };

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

interface SendNewsletterCampaignProps {
  initialStats: Stats;
  initialCampaigns: Campaign[];
}

export default function SendNewsletterCampaign({
  initialStats,
  initialCampaigns,
}: SendNewsletterCampaignProps) {
  const [subject, setSubject] = useState("");
  const [content, setContent] = useState("");
  const [imageBase64, setImageBase64] = useState("");
  const [showPreview, setShowPreview] = useState(false);
  const [testMode, setTestMode] = useState(true);
  const [loading, setLoading] = useState(false);
  const [stats] = useState<Stats>(initialStats);
  const [campaigns, setCampaigns] = useState<Campaign[]>(initialCampaigns);
  const [showCampaigns, setShowCampaigns] = useState(false);
  // What the last action on a campaign of the history answered, shown in its card
  const [campaignNotice, setCampaignNotice] = useState<CampaignNotice | null>(null);
  const [deliveryNotice, setDeliveryNotice] = useState<{ success: boolean; message: string } | null>(null);
  const [result, setResult] = useState<{
    success: boolean;
    message: string;
  } | null>(null);

  // Convert image to base64
  const handleImageUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    // Validate file size (max 500KB for emails)
    if (file.size > 500000) {
      setResult({
        success: false,
        message: "Image too large. Please use an image under 500KB.",
      });
      return;
    }

    const reader = new FileReader();
    reader.onloadend = () => {
      setImageBase64(reader.result as string);
    };
    reader.readAsDataURL(file);
  };

  // Insert image into content
  const insertImage = () => {
    if (!imageBase64) return;

    const imageHtml = `
<div style="text-align: center; margin: 30px 0;">
  <img src="${imageBase64}" alt="Campaign Image" style="max-width: 100%; height: auto; border-radius: 8px;" />
</div>`;

    // Insert at cursor position or at the end
    setContent((prev) => prev + imageHtml);
    setImageBase64(""); // Clear after insert
  };

  // Manejar el envío del newsletter con lotes
  const handleSend = async () => {
    if (!subject || !content) {
      setResult({
        success: false,
        message: "Please provide both subject and content.",
      });
      return;
    }

    setLoading(true);
    setResult(null);

    const response = await createAndSendBatchCampaign(
      subject,
      content,
      testMode
    );

    setResult(response);
    setLoading(false);

    if (response.success && !testMode) {
      await refreshCampaigns();

      setSubject("");
      setContent("");
      setImageBase64("");
    }
  };

  // Continuar una campaña existente
  const refreshCampaigns = async () => {
    const campaignsData = await getAllCampaigns();
    if (campaignsData.success) {
      setCampaigns(campaignsData.campaigns as Campaign[]);
    }
  };

  // The server checks bounces in Resend first. If the last batch bounced over
  // the limit it sends nothing and asks: the admin confirms in the card
  const handleContinueCampaign = async (campaignId: string, confirmHighBounceRate = false) => {
    setLoading(true);
    setResult(null);
    setCampaignNotice(null);

    const response = await continueBatchCampaign(campaignId, { confirmHighBounceRate });

    setCampaignNotice({
      campaignId,
      success: response.success,
      message: response.message,
      needsBounceConfirmation: response.needsBounceConfirmation,
    });
    setLoading(false);
    await refreshCampaigns();
  };

  // Asks Resend how the sent emails ended, without sending anything
  const handleCheckDelivery = async () => {
    setLoading(true);
    setDeliveryNotice(null);
    const response = await refreshCampaignDeliveryAction();
    setDeliveryNotice(response);
    setLoading(false);
    await refreshCampaigns();
  };

  const useTemplate = () => {
    setSubject("🎃 Professional websites for small and medium businesses");
    setContent(`<!DOCTYPE html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>Professional Web Development - RC Web Solutions</title>
    <style>
      * { margin: 0; padding: 0; box-sizing: border-box; }
      body { font-family: 'Arial', 'Helvetica', sans-serif; background-color: #0a0a0a; color: #ffffff; line-height: 1.6; padding: 20px 0; }
      .email-container { max-width: 600px; margin: 0 auto; background: linear-gradient(135deg, #1a0a2e 0%, #0f0617 100%); border: 2px solid #ff6b00; border-radius: 15px; overflow: hidden; }
      .header { background: linear-gradient(135deg, #1e0835 0%, #0a0014 100%); padding: 40px 25px; text-align: center; border-bottom: 3px solid #ff6b00; }
      .pumpkin-emoji { font-size: 60px; margin-bottom: 10px; }
      .logo { font-size: 28px; font-weight: bold; color: #ffa500; text-shadow: 2px 2px 4px rgba(0, 0, 0, 0.5); margin: 15px 0 10px; }
      .subtitle { color: #e0e0e0; font-size: 14px; margin-top: 8px; line-height: 1.5; }
      .main-content { padding: 45px 30px; }
      .halloween-title { text-align: center; font-size: 32px; color: #ff6b00; margin-bottom: 25px; text-shadow: 2px 2px 8px rgba(255, 107, 0, 0.5); font-weight: bold; line-height: 1.3; }
      .greeting { color: #ffffff; font-size: 18px; margin-bottom: 20px; line-height: 1.5; }
      .intro-text { text-align: center; font-size: 16px; color: #d4d4d4; margin-bottom: 30px; line-height: 1.8; padding: 0 10px; }
      .highlight-box { background: rgba(255, 107, 0, 0.1); border-left: 4px solid #ff6b00; padding: 25px 20px; margin: 35px 0; border-radius: 8px; }
      .highlight-text { font-size: 18px; font-weight: bold; color: #ffa500; text-align: center; line-height: 1.6; }
      .pricing-card { background: rgba(255, 255, 255, 0.05); border: 2px solid #ff6b00; border-radius: 12px; padding: 30px 25px; margin-bottom: 30px; }
      .plan-name { font-size: 24px; font-weight: bold; color: #ffa500; margin-bottom: 15px; line-height: 1.3; }
      .plan-price { font-size: 32px; font-weight: bold; color: #ff6b00; margin: 20px 0 15px; line-height: 1.2; }
      .price-range { color: #b0b0b0; font-size: 16px; margin-bottom: 12px; line-height: 1.5; }
      .plan-duration { color: #b0b0b0; font-size: 14px; margin-bottom: 18px; line-height: 1.5; }
      .plan-description { color: #d4d4d4; margin-bottom: 25px; font-size: 15px; line-height: 1.6; }
      .features-list { list-style: none; margin: 25px 0; padding: 0; }
      .features-list li { padding: 10px 0; color: #d4d4d4; font-size: 14px; position: relative; padding-left: 25px; line-height: 1.6; }
      .features-list li:before { content: '🎃'; position: absolute; left: 0; font-size: 16px; top: 8px; }
      .ideal-for { background: rgba(255, 165, 0, 0.1); padding: 15px; border-radius: 8px; color: #ffa500; font-style: italic; font-size: 13px; margin-top: 20px; line-height: 1.5; }
      .cta-button { display: inline-block; background: linear-gradient(135deg, #ff6b00 0%, #ff9500 100%); color: #ffffff; padding: 15px 35px; text-decoration: none; border-radius: 30px; font-weight: bold; font-size: 16px; margin: 15px 0; text-align: center; box-shadow: 0 4px 15px rgba(255, 107, 0, 0.4); }
      .benefits-section { margin: 45px 0; padding: 35px 30px; background: rgba(255, 165, 0, 0.05); border-radius: 12px; }
      .benefits-title { font-size: 22px; color: #ffa500; margin-bottom: 25px; text-align: center; font-weight: bold; line-height: 1.3; }
      .benefit-item { padding: 15px 0; color: #d4d4d4; font-size: 15px; display: flex; align-items: flex-start; line-height: 1.6; }
      .benefit-icon { font-size: 24px; margin-right: 15px; flex-shrink: 0; }
      .footer { background: #0a0014; padding: 35px 25px; text-align: center; border-top: 2px solid #ff6b00; }
      .footer-text { color: #888; font-size: 13px; margin-bottom: 18px; line-height: 1.6; }
      .social-links { margin: 25px 0; line-height: 1.8; }
      .social-links a { color: #ffa500; text-decoration: none; margin: 0 10px; font-size: 14px; }
      .contact-info { color: #b0b0b0; font-size: 13px; margin: 20px 0; line-height: 1.8; }
      .contact-info a { color: #ffa500; text-decoration: none; }
      @media only screen and (max-width: 600px) {
        .email-container { border-radius: 0; }
        .main-content { padding: 35px 20px; }
        .halloween-title { font-size: 26px; margin-bottom: 20px; }
        .plan-price { font-size: 28px; }
        .pricing-card { padding: 25px 20px; margin-bottom: 25px; }
        .benefits-section { margin: 35px 0; padding: 25px 20px; }
        .benefit-item { padding: 12px 0; }
      }
    </style>
  </head>
  <body>
    <div class="email-container">
      <div class="header">
        <div class="pumpkin-emoji">🎃</div>
        <div class="logo">RC Web Solutions LLC</div>
        <div class="subtitle">Transforming Digital Presence for Small & Medium Businesses</div>
      </div>
      <div class="main-content">
        <h1 class="halloween-title">👻 Professional Web Development Services 👻</h1>
        <p class="greeting">Dear Valued Customer,</p>
        <p class="intro-text">
          This Halloween season, take your business to the next level. 🕸️<br />
          <strong>Transform your digital presence</strong> with our professional web development services designed for <strong>small and medium-sized businesses</strong> ready to grow.
        </p>
        <div class="highlight-box">
          <p class="highlight-text">🦇 Flexible Pricing & Payment Plans Available 🦇<br /><span style="font-size: 14px; color: #d4d4d4">50% Deposit • 50% on Completion</span></p>
        </div>
        <div class="pricing-section">
          <div class="pricing-card">
            <div class="plan-name">👻 Landing Pages</div>
            <div class="plan-price">Starting at $1,000</div>
            <div class="price-range">Price Range: $1,000 - $2,000</div>
            <div class="plan-duration">1-2 weeks delivery</div>
            <div class="plan-description">Single page focused on conversions</div>
            <ul class="features-list">
              <li>Lead generation</li>
              <li>Service showcase</li>
              <li>Event promotion</li>
              <li>Quick online presence</li>
              <li>Mobile-optimized design</li>
              <li>Contact form integration</li>
              <li>Basic SEO setup</li>
            </ul>
            <div class="ideal-for">✨ Perfect for: New businesses, product launches, event promotion</div>
            <center><a href="https://www.rcweb.dev/#pricing" class="cta-button">View Details 🚀</a></center>
          </div>
          <div class="pricing-card" style="border-color: #ffa500; border-width: 3px">
            <div style="background: #ffa500; color: #000; display: inline-block; padding: 5px 15px; border-radius: 20px; font-size: 12px; font-weight: bold; margin-bottom: 10px;">⭐ MOST POPULAR</div>
            <div class="plan-name">🎃 Professional Websites</div>
            <div class="plan-price">Starting at $3,000</div>
            <div class="price-range">Price Range: $3,000 - $6,000</div>
            <div class="plan-duration">3-4 weeks delivery</div>
            <div class="plan-description">5-10 pages with custom design</div>
            <ul class="features-list">
              <li>Small businesses</li>
              <li>Professional services</li>
              <li>Portfolios</li>
              <li>Company websites</li>
              <li>Responsive design</li>
              <li>SEO optimization</li>
              <li>Analytics integration</li>
              <li>30-day support</li>
            </ul>
            <div class="ideal-for">✨ Perfect for: Established businesses, professional services, portfolios</div>
            <center><a href="https://www.rcweb.dev/#pricing" class="cta-button">Get Started! 🔥</a></center>
          </div>
        </div>
        <div class="benefits-section">
          <div class="benefits-title">🕷️ Why Choose RC Web Solutions? 🕷️</div>
          <div class="benefit-item"><span class="benefit-icon">⚡</span><div><strong>Fast Development:</strong> Your website ready in 2-5 weeks, not months</div></div>
          <div class="benefit-item"><span class="benefit-icon">💰</span><div><strong>Flexible Payment:</strong> 50% upfront, 50% on completion - No surprises</div></div>
          <div class="benefit-item"><span class="benefit-icon">🎨</span><div><strong>Modern Design:</strong> Websites that convert visitors into customers</div></div>
          <div class="benefit-item"><span class="benefit-icon">📱</span><div><strong>100% Responsive:</strong> Perfect on any device</div></div>
          <div class="benefit-item"><span class="benefit-icon">🔒</span><div><strong>Security Included:</strong> Protection and best practices from day one</div></div>
          <div class="benefit-item"><span class="benefit-icon">📞</span><div><strong>Dedicated Support:</strong> Fast responses when you need them</div></div>
        </div>
        <center style="margin: 40px 0">
          <p style="color: #d4d4d4; margin-bottom: 20px; font-size: 16px">Ready to transform your digital presence?</p>
          <a href="https://www.rcweb.dev/#contact" class="cta-button">Schedule a Free Consultation 📅</a>
          <p style="color: #b0b0b0; margin-top: 15px; font-size: 13px">Or call us directly: <a href="tel:+13463757534" style="color: #ffa500">+1 (346) 375-7534</a></p>
        </center>
      </div>
      <div class="footer">
        <div class="footer-text">RC Web Solutions LLC<br />${COMPANY_POSTAL_ADDRESS}</div>
        <div class="social-links">
          <a href="${siteConfig.social.linkedin}">LinkedIn</a> |
          <a href="${siteConfig.social.facebook}">Facebook</a> |
          <a href="${siteConfig.social.instagram}">Instagram</a> |
          <a href="${siteConfig.social.nextdoor}">Nextdoor</a> |
          <a href="${siteConfig.social.tiktok}">TikTok</a> |
          <a href="${siteConfig.social.youtube}">YouTube</a> |
          <a href="${siteConfig.social.x}">X</a>
        </div>
        <div class="contact-info">
          Email: <a href="mailto:contactus@rcweb.dev">contactus@rcweb.dev</a><br />
          Web: <a href="https://www.rcweb.dev">rcweb.dev</a>
        </div>
        <div class="footer-text" style="margin-top: 20px">
          © ${new Date().getFullYear()} RC Web Solutions LLC. All rights reserved.<br />
          <a href="https://www.rcweb.dev/privacy-policy" style="color: #888; font-size: 12px">Privacy Policy</a> |
          <a href="https://www.rcweb.dev/terms-of-service" style="color: #888; font-size: 12px">Terms of Service</a>
        </div>
        <div style="margin-top: 20px; font-size: 12px; color: #666">Don't want to receive these emails? <a href="{{unsubscribe_url}}" style="color: #888">Unsubscribe</a></div>
      </div>
    </div>
  </body>
</html>`);
  };

  const useWhyWebsiteTemplateES = () => {
    setSubject("¿Por qué tu negocio necesita un sitio web profesional?");
    setContent(`<!DOCTYPE html>
<html lang="es">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <link rel="preconnect" href="https://fonts.googleapis.com">
    <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
    <link href="https://fonts.googleapis.com/css2?family=Iceland&family=Inter:wght@400;600;700&display=swap" rel="stylesheet">
    <title>¿Por qué tu negocio necesita un sitio web?</title>
    <style>
        @import url('https://fonts.googleapis.com/css2?family=Iceland&family=Inter:wght@400;600;700&display=swap');
        * { margin: 0; padding: 0; box-sizing: border-box; }
        body { font-family: 'Inter', Arial, sans-serif; background-color: #f4f4f4; line-height: 1.6; }
        .container { max-width: 600px; margin: 0 auto; background-color: #ffffff; }
        .header { background: linear-gradient(135deg, #1a1a1a 0%, #2d2d2d 100%); padding: 40px 20px; text-align: center; }
        .logo { font-family: 'Iceland', Arial, sans-serif; font-size: 32px; color: #D4AF37; margin: 0; letter-spacing: 1px; }
        .tagline { color: #ffffff; font-size: 14px; margin-top: 10px; }
        .hero { background: linear-gradient(135deg, #D4AF37 0%, #B8941F 100%); padding: 30px 20px; text-align: center; color: #1a1a1a; }
        .hero-title { font-family: 'Iceland', Arial, sans-serif; font-size: 28px; margin-bottom: 10px; line-height: 1.2; }
        .hero-subtitle { font-size: 16px; line-height: 1.5; }
        .content { padding: 40px 30px; }
        .section-title { font-family: 'Iceland', Arial, sans-serif; font-size: 24px; color: #D4AF37; margin: 30px 0 20px 0; text-align: center; letter-spacing: 0.5px; }
        .reason-card { background: #f9fafb; border-left: 4px solid #D4AF37; padding: 20px; margin-bottom: 20px; border-radius: 8px; }
        .reason-icon { font-size: 32px; margin-bottom: 10px; }
        .reason-title { font-size: 18px; font-weight: 700; color: #1a1a1a; margin-bottom: 10px; }
        .reason-text { color: #4a5568; font-size: 15px; line-height: 1.7; }
        .stat-box { background: linear-gradient(135deg, #1a1a1a 0%, #2d2d2d 100%); padding: 25px; margin: 30px 0; border-radius: 12px; text-align: center; }
        .stat-number { font-family: 'Iceland', Arial, sans-serif; font-size: 48px; color: #D4AF37; margin-bottom: 5px; }
        .stat-text { color: #ffffff; font-size: 14px; }
        .cta-section { background: #f9fafb; padding: 30px; text-align: center; margin: 30px 0; border-radius: 12px; }
        .cta-button { display: inline-block; background: linear-gradient(135deg, #D4AF37 0%, #B8941F 100%); color: #1a1a1a; padding: 18px 40px; text-decoration: none; border-radius: 30px; font-weight: 700; font-size: 16px; box-shadow: 0 4px 15px rgba(212, 175, 55, 0.3); margin-top: 15px; }
        .footer { background: #1a1a1a; padding: 30px 20px; text-align: center; color: #9CA3AF; }
        .footer-logo { color: #D4AF37; font-family: 'Iceland', Arial, sans-serif; font-size: 20px; margin-bottom: 15px; }
        .footer-links { margin: 20px 0; }
        .footer-links a { color: #D4AF37; text-decoration: none; margin: 0 10px; font-size: 14px; }
        .checklist { margin: 20px 0; }
        .checklist-item { display: flex; align-items: flex-start; margin-bottom: 12px; color: #4a5568; }
        .checklist-icon { color: #10B981; font-size: 20px; margin-right: 10px; flex-shrink: 0; }
        @media only screen and (max-width: 600px) {
            .content { padding: 30px 20px; }
            .hero-title { font-size: 24px; }
            .stat-number { font-size: 40px; }
        }
    </style>
</head>
<body>
    <div class="container">
        <!-- Header -->
        <div class="header">
            <h1 class="logo">RC WEB SOLUTIONS</h1>
            <p class="tagline">Transformando Negocios Digitalmente</p>
        </div>

        <!-- Hero -->
        <div class="hero">
            <h2 class="hero-title">¿Tu Negocio Aún No Tiene Sitio Web?</h2>
            <p class="hero-subtitle">Estás perdiendo clientes todos los días</p>
        </div>

        <!-- Main Content -->
        <div class="content">
            <p style="color: #4a5568; font-size: 16px; margin-bottom: 25px; line-height: 1.7;">
                Hola,
            </p>
            <p style="color: #4a5568; font-size: 16px; margin-bottom: 25px; line-height: 1.7;">
                <strong>El 97% de los consumidores buscan negocios locales en línea antes de visitarlos</strong>.
                Si tu negocio no aparece, simplemente no existes para la mayoría de tus clientes potenciales.
            </p>

            <!-- Stats -->
            <div class="stat-box">
                <div class="stat-number">81%</div>
                <div class="stat-text">de los consumidores investigan en línea antes de comprar</div>
            </div>

            <h3 class="section-title">📈 POR QUÉ TU NEGOCIO NECESITA UN SITIO WEB</h3>

            <!-- Reason 1 -->
            <div class="reason-card">
                <div class="reason-icon">🎯</div>
                <div class="reason-title">1. Credibilidad Instantánea</div>
                <div class="reason-text">
                    Los clientes confían más en negocios con presencia web profesional. Un sitio web bien diseñado
                    transmite profesionalismo y legitimidad. Sin uno, pierdes credibilidad frente a tu competencia.
                </div>
            </div>

            <!-- Reason 2 -->
            <div class="reason-card">
                <div class="reason-icon">🚀</div>
                <div class="reason-title">2. Abierto 24/7 Sin Días Libres</div>
                <div class="reason-text">
                    Tu sitio web trabaja mientras duermes. Los clientes pueden conocer tus servicios, ver tus productos
                    y contactarte a cualquier hora. Es como tener un vendedor que nunca descansa.
                </div>
            </div>

            <!-- Reason 3 -->
            <div class="reason-card">
                <div class="reason-icon">💰</div>
                <div class="reason-title">3. Marketing Más Económico</div>
                <div class="reason-text">
                    Comparado con publicidad tradicional (radio, TV, volantes), un sitio web es la forma más
                    económica de promocionar tu negocio. Una inversión única que genera resultados por años.
                </div>
            </div>

            <!-- Reason 4 -->
            <div class="reason-card">
                <div class="reason-icon">📱</div>
                <div class="reason-title">4. Te Encuentran en Google</div>
                <div class="reason-text">
                    Sin sitio web, no apareces en búsquedas de Google. Tus clientes potenciales te están buscando
                    ahora mismo, pero están encontrando a tu competencia en su lugar.
                </div>
            </div>

            <!-- Reason 5 -->
            <div class="reason-card">
                <div class="reason-icon">🎨</div>
                <div class="reason-title">5. Control Total de Tu Imagen</div>
                <div class="reason-text">
                    Facebook e Instagram pueden cerrar o limitar tu cuenta en cualquier momento. Tu sitio web
                    es TUYO. Nadie puede quitártelo ni cambiar las reglas del juego.
                </div>
            </div>

            <!-- Reason 6 -->
            <div class="reason-card">
                <div class="reason-icon">📊</div>
                <div class="reason-title">6. Datos y Análisis Valiosos</div>
                <div class="reason-text">
                    Con tu sitio web puedes saber exactamente cuántas personas te visitan, qué servicios les
                    interesan más y de dónde vienen. Información valiosa para tomar mejores decisiones de negocio.
                </div>
            </div>

            <!-- Real Impact Section -->
            <h3 class="section-title">💡 EL IMPACTO REAL EN TU NEGOCIO</h3>

            <div class="checklist">
                <div class="checklist-item">
                    <span class="checklist-icon">✓</span>
                    <span><strong>Más Clientes:</strong> Llega a personas que nunca hubieran conocido tu negocio</span>
                </div>
                <div class="checklist-item">
                    <span class="checklist-icon">✓</span>
                    <span><strong>Menos Preguntas Repetitivas:</strong> Tu sitio responde horarios, precios, servicios</span>
                </div>
                <div class="checklist-item">
                    <span class="checklist-icon">✓</span>
                    <span><strong>Ventas Mientras Duermes:</strong> Sistema de cotizaciones automático</span>
                </div>
                <div class="checklist-item">
                    <span class="checklist-icon">✓</span>
                    <span><strong>Competir con Grandes:</strong> Imagen profesional sin importar el tamaño</span>
                </div>
                <div class="checklist-item">
                    <span class="checklist-icon">✓</span>
                    <span><strong>Expandir sin Límites:</strong> Vende en toda tu ciudad, estado o país</span>
                </div>
            </div>

            <!-- Myth Busting -->
            <div style="background: #FEF3C7; border-left: 4px solid #F59E0B; padding: 20px; margin: 30px 0; border-radius: 8px;">
                <h4 style="color: #92400E; margin-bottom: 15px; font-size: 18px;">
                    ⚠️ Mitos Comunes Que Te Están Frenando
                </h4>
                <div style="color: #78350F; font-size: 14px; line-height: 1.8;">
                    <p style="margin-bottom: 10px;"><strong>"Es muy caro"</strong> → Desde $1,000, menos que un stand en una feria</p>
                    <p style="margin-bottom: 10px;"><strong>"No sé de tecnología"</strong> → Nosotros nos encargamos de todo</p>
                    <p style="margin-bottom: 10px;"><strong>"Tengo Facebook"</strong> → Facebook complementa, no reemplaza tu sitio</p>
                    <p style="margin-bottom: 0;"><strong>"Mi negocio es pequeño"</strong> → Por eso necesitas más visibilidad</p>
                </div>
            </div>

            <!-- CTA Section -->
            <div class="cta-section">
                <h3 style="font-family: 'Iceland', Arial, sans-serif; font-size: 24px; color: #1a1a1a; margin-bottom: 15px;">
                    ¿Listo para Llevar Tu Negocio al Siguiente Nivel?
                </h3>
                <p style="color: #4a5568; margin-bottom: 20px; font-size: 15px;">
                    Agenda una consulta GRATUITA de 30 minutos y descubre cómo un sitio web
                    puede transformar tu negocio.
                </p>
                <a href="https://www.rcweb.dev/#contact" class="cta-button">
                    📞 AGENDA TU CONSULTA GRATIS
                </a>
                <p style="color: #6B7280; margin-top: 20px; font-size: 13px;">
                    O llámanos directamente: <strong style="color: #D4AF37;">(346) 375-7534</strong>
                </p>
            </div>

            <!-- Pricing Preview -->
            <div style="text-align: center; margin: 30px 0;">
                <p style="color: #4a5568; margin-bottom: 15px; font-size: 15px;">
                    <strong>Paquetes desde $1,000</strong> • <strong>Planes de Pago 50/50</strong>
                </p>
                <p style="color: #6B7280; font-size: 13px; line-height: 1.6;">
                    Landing Pages | Sitios Corporativos | Tiendas en Línea<br>
                    Diseño Responsive | SEO Incluido | Soporte 30 Días
                </p>
            </div>

            <p style="color: #4a5568; font-size: 16px; margin-top: 30px; line-height: 1.7;">
                No esperes más. Cada día sin sitio web es un día donde tus competidores
                están ganando los clientes que deberían ser tuyos.
            </p>

            <p style="color: #D4AF37; font-size: 16px; margin-top: 25px; line-height: 1.7; font-weight: 600;">
                Saludos,<br>
                Randy Caballero<br>
                <span style="font-size: 14px; color: #9CA3AF; font-weight: 400;">Founder, RC Web Solutions LLC</span>
            </p>
        </div>

        <!-- Footer -->
        <div class="footer">
            <div class="footer-logo">RC WEB SOLUTIONS LLC</div>
            <p style="margin-bottom: 15px; font-size: 14px;">${COMPANY_POSTAL_ADDRESS}</p>

            <div class="footer-links">
                <a href="tel:3463757534">📞 (346) 375-7534</a><br>
                <a href="mailto:contactus@rcweb.dev">✉️ contactus@rcweb.dev</a><br>
                <a href="https://www.rcweb.dev">🌐 rcweb.dev</a>
            </div>

            <div style="margin-top: 25px; padding-top: 20px; border-top: 1px solid #4a5568;">
                <p style="font-size: 12px; line-height: 1.6; margin-bottom: 10px;">
                    Transformamos pequeños y medianos negocios con soluciones web profesionales
                </p>
                <p style="font-size: 11px; color: #6B7280;">
                    © ${new Date().getFullYear()} RC Web Solutions LLC. Todos los derechos reservados.
                </p>
            </div>
        </div>
    </div>
</body>
</html>`);
  };

  const useWhyWebsiteTemplateEN = () => {
    setSubject("Why Your Business Needs a Professional Website");
    setContent(`<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <link rel="preconnect" href="https://fonts.googleapis.com">
    <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
    <link href="https://fonts.googleapis.com/css2?family=Iceland&family=Inter:wght@400;600;700&display=swap" rel="stylesheet">
    <title>Why Your Business Needs a Website</title>
    <style>
        @import url('https://fonts.googleapis.com/css2?family=Iceland&family=Inter:wght@400;600;700&display=swap');
        * { margin: 0; padding: 0; box-sizing: border-box; }
        body { font-family: 'Inter', Arial, sans-serif; background-color: #f4f4f4; line-height: 1.6; }
        .container { max-width: 600px; margin: 0 auto; background-color: #ffffff; }
        .header { background: linear-gradient(135deg, #1a1a1a 0%, #2d2d2d 100%); padding: 40px 20px; text-align: center; }
        .logo { font-family: 'Iceland', Arial, sans-serif; font-size: 32px; color: #D4AF37; margin: 0; letter-spacing: 1px; }
        .tagline { color: #ffffff; font-size: 14px; margin-top: 10px; }
        .hero { background: linear-gradient(135deg, #D4AF37 0%, #B8941F 100%); padding: 30px 20px; text-align: center; color: #1a1a1a; }
        .hero-title { font-family: 'Iceland', Arial, sans-serif; font-size: 28px; margin-bottom: 10px; line-height: 1.2; }
        .hero-subtitle { font-size: 16px; line-height: 1.5; }
        .content { padding: 40px 30px; }
        .section-title { font-family: 'Iceland', Arial, sans-serif; font-size: 24px; color: #D4AF37; margin: 30px 0 20px 0; text-align: center; letter-spacing: 0.5px; }
        .reason-card { background: #f9fafb; border-left: 4px solid #D4AF37; padding: 20px; margin-bottom: 20px; border-radius: 8px; }
        .reason-icon { font-size: 32px; margin-bottom: 10px; }
        .reason-title { font-size: 18px; font-weight: 700; color: #1a1a1a; margin-bottom: 10px; }
        .reason-text { color: #4a5568; font-size: 15px; line-height: 1.7; }
        .stat-box { background: linear-gradient(135deg, #1a1a1a 0%, #2d2d2d 100%); padding: 25px; margin: 30px 0; border-radius: 12px; text-align: center; }
        .stat-number { font-family: 'Iceland', Arial, sans-serif; font-size: 48px; color: #D4AF37; margin-bottom: 5px; }
        .stat-text { color: #ffffff; font-size: 14px; }
        .cta-section { background: #f9fafb; padding: 30px; text-align: center; margin: 30px 0; border-radius: 12px; }
        .cta-button { display: inline-block; background: linear-gradient(135deg, #D4AF37 0%, #B8941F 100%); color: #1a1a1a; padding: 18px 40px; text-decoration: none; border-radius: 30px; font-weight: 700; font-size: 16px; box-shadow: 0 4px 15px rgba(212, 175, 55, 0.3); margin-top: 15px; }
        .footer { background: #1a1a1a; padding: 30px 20px; text-align: center; color: #9CA3AF; }
        .footer-logo { color: #D4AF37; font-family: 'Iceland', Arial, sans-serif; font-size: 20px; margin-bottom: 15px; }
        .footer-links { margin: 20px 0; }
        .footer-links a { color: #D4AF37; text-decoration: none; margin: 0 10px; font-size: 14px; }
        .checklist { margin: 20px 0; }
        .checklist-item { display: flex; align-items: flex-start; margin-bottom: 12px; color: #4a5568; }
        .checklist-icon { color: #10B981; font-size: 20px; margin-right: 10px; flex-shrink: 0; }
        @media only screen and (max-width: 600px) {
            .content { padding: 30px 20px; }
            .hero-title { font-size: 24px; }
            .stat-number { font-size: 40px; }
        }
    </style>
</head>
<body>
    <div class="container">
        <!-- Header -->
        <div class="header">
            <h1 class="logo">RC WEB SOLUTIONS</h1>
            <p class="tagline">Transforming Businesses Digitally</p>
        </div>

        <!-- Hero -->
        <div class="hero">
            <h2 class="hero-title">Your Business Still Doesn't Have a Website?</h2>
            <p class="hero-subtitle">You're losing customers every day</p>
        </div>

        <!-- Main Content -->
        <div class="content">
            <p style="color: #4a5568; font-size: 16px; margin-bottom: 25px; line-height: 1.7;">
                Hello,
            </p>
            <p style="color: #4a5568; font-size: 16px; margin-bottom: 25px; line-height: 1.7;">
                <strong>97% of consumers search for local businesses online before visiting them</strong>.
                If your business doesn't show up, you simply don't exist for the majority of your potential customers.
            </p>

            <!-- Stats -->
            <div class="stat-box">
                <div class="stat-number">81%</div>
                <div class="stat-text">of consumers research online before making a purchase</div>
            </div>

            <h3 class="section-title">📈 WHY YOUR BUSINESS NEEDS A WEBSITE</h3>

            <!-- Reason 1 -->
            <div class="reason-card">
                <div class="reason-icon">🎯</div>
                <div class="reason-title">1. Instant Credibility</div>
                <div class="reason-text">
                    Customers trust businesses with a professional web presence more. A well-designed website
                    conveys professionalism and legitimacy. Without one, you lose credibility against your competition.
                </div>
            </div>

            <!-- Reason 2 -->
            <div class="reason-card">
                <div class="reason-icon">🚀</div>
                <div class="reason-title">2. Open 24/7 Without Days Off</div>
                <div class="reason-text">
                    Your website works while you sleep. Customers can learn about your services, view your products,
                    and contact you at any time. It's like having a salesperson who never rests.
                </div>
            </div>

            <!-- Reason 3 -->
            <div class="reason-card">
                <div class="reason-icon">💰</div>
                <div class="reason-title">3. Most Cost-Effective Marketing</div>
                <div class="reason-text">
                    Compared to traditional advertising (radio, TV, flyers), a website is the most
                    economical way to promote your business. A one-time investment that generates results for years.
                </div>
            </div>

            <!-- Reason 4 -->
            <div class="reason-card">
                <div class="reason-icon">📱</div>
                <div class="reason-title">4. They Find You on Google</div>
                <div class="reason-text">
                    Without a website, you don't appear in Google searches. Your potential customers are searching for you
                    right now, but they're finding your competition instead.
                </div>
            </div>

            <!-- Reason 5 -->
            <div class="reason-card">
                <div class="reason-icon">🎨</div>
                <div class="reason-title">5. Full Control of Your Image</div>
                <div class="reason-text">
                    Facebook and Instagram can close or limit your account at any time. Your website
                    is YOURS. No one can take it away or change the rules of the game.
                </div>
            </div>

            <!-- Reason 6 -->
            <div class="reason-card">
                <div class="reason-icon">📊</div>
                <div class="reason-title">6. Valuable Data & Analytics</div>
                <div class="reason-text">
                    With your website, you can know exactly how many people visit you, which services they're
                    most interested in, and where they come from. Valuable information to make better business decisions.
                </div>
            </div>

            <!-- Real Impact Section -->
            <h3 class="section-title">💡 THE REAL IMPACT ON YOUR BUSINESS</h3>

            <div class="checklist">
                <div class="checklist-item">
                    <span class="checklist-icon">✓</span>
                    <span><strong>More Customers:</strong> Reach people who would never have known about your business</span>
                </div>
                <div class="checklist-item">
                    <span class="checklist-icon">✓</span>
                    <span><strong>Fewer Repetitive Questions:</strong> Your site answers hours, prices, services</span>
                </div>
                <div class="checklist-item">
                    <span class="checklist-icon">✓</span>
                    <span><strong>Sales While You Sleep:</strong> Automatic quote system</span>
                </div>
                <div class="checklist-item">
                    <span class="checklist-icon">✓</span>
                    <span><strong>Compete with the Big Players:</strong> Professional image regardless of size</span>
                </div>
                <div class="checklist-item">
                    <span class="checklist-icon">✓</span>
                    <span><strong>Expand Without Limits:</strong> Sell in your entire city, state, or country</span>
                </div>
            </div>

            <!-- Myth Busting -->
            <div style="background: #FEF3C7; border-left: 4px solid #F59E0B; padding: 20px; margin: 30px 0; border-radius: 8px;">
                <h4 style="color: #92400E; margin-bottom: 15px; font-size: 18px;">
                    ⚠️ Common Myths Holding You Back
                </h4>
                <div style="color: #78350F; font-size: 14px; line-height: 1.8;">
                    <p style="margin-bottom: 10px;"><strong>"It's too expensive"</strong> → Starting at $1,000, less than a trade show booth</p>
                    <p style="margin-bottom: 10px;"><strong>"I don't know tech"</strong> → We handle everything for you</p>
                    <p style="margin-bottom: 10px;"><strong>"I have Facebook"</strong> → Facebook complements, doesn't replace your site</p>
                    <p style="margin-bottom: 0;"><strong>"My business is small"</strong> → That's why you need more visibility</p>
                </div>
            </div>

            <!-- CTA Section -->
            <div class="cta-section">
                <h3 style="font-family: 'Iceland', Arial, sans-serif; font-size: 24px; color: #1a1a1a; margin-bottom: 15px;">
                    Ready to Take Your Business to the Next Level?
                </h3>
                <p style="color: #4a5568; margin-bottom: 20px; font-size: 15px;">
                    Schedule a FREE 30-minute consultation and discover how a website
                    can transform your business.
                </p>
                <a href="https://www.rcweb.dev/#contact" class="cta-button">
                    📞 SCHEDULE YOUR FREE CONSULTATION
                </a>
                <p style="color: #6B7280; margin-top: 20px; font-size: 13px;">
                    Or call us directly: <strong style="color: #D4AF37;">(346) 375-7534</strong>
                </p>
            </div>

            <!-- Pricing Preview -->
            <div style="text-align: center; margin: 30px 0;">
                <p style="color: #4a5568; margin-bottom: 15px; font-size: 15px;">
                    <strong>Packages starting at $1,000</strong> • <strong>50/50 Payment Plans</strong>
                </p>
                <p style="color: #6B7280; font-size: 13px; line-height: 1.6;">
                    Landing Pages | Corporate Websites | Online Stores<br>
                    Responsive Design | SEO Included | 30-Day Support
                </p>
            </div>

            <p style="color: #4a5568; font-size: 16px; margin-top: 30px; line-height: 1.7;">
                Don't wait any longer. Every day without a website is a day where your competitors
                are winning the customers who should be yours.
            </p>

            <p style="color: #D4AF37; font-size: 16px; margin-top: 25px; line-height: 1.7; font-weight: 600;">
                Best regards,<br>
                Randy Caballero<br>
                <span style="font-size: 14px; color: #9CA3AF; font-weight: 400;">Founder, RC Web Solutions LLC</span>
            </p>
        </div>

        <!-- Footer -->
        <div class="footer">
            <div class="footer-logo">RC WEB SOLUTIONS LLC</div>
            <p style="margin-bottom: 15px; font-size: 14px;">${COMPANY_POSTAL_ADDRESS}</p>

            <div class="footer-links">
                <a href="tel:3463757534">📞 (346) 375-7534</a><br>
                <a href="mailto:contactus@rcweb.dev">✉️ contactus@rcweb.dev</a><br>
                <a href="https://www.rcweb.dev">🌐 rcweb.dev</a>
            </div>

            <div style="margin-top: 25px; padding-top: 20px; border-top: 1px solid #4a5568;">
                <p style="font-size: 12px; line-height: 1.6; margin-bottom: 10px;">
                    Transforming small and medium businesses with professional web solutions
                </p>
                <p style="font-size: 11px; color: #6B7280;">
                    © ${new Date().getFullYear()} RC Web Solutions LLC. All rights reserved.
                </p>
            </div>
        </div>
    </div>
</body>
</html>`);
  };

  // Batches after the first one, when every day's campaign quota is free
  const moreBatches = campaignBatchCount(stats.emails.eligible) - 1;

  return (
    <div className="min-h-screen bg-gray-900 pb-8 px-8 pt-24 sm:pt-32">
      <div className="max-w-4xl mx-auto">
        {/* Header */}
        <div className="mb-8">
          <h1 className="text-4xl text-gold mb-4 font-iceland">
            Send Newsletter
          </h1>

          {/* 3. El JSX ahora funciona porque el estado tiene la estructura esperada */}
          <div className="bg-gray-800/50 p-4 rounded-lg font-inter mb-4">
            <p className="text-white mb-2">
              <span className="text-gold font-bold">
                {stats.emails.eligible}
              </span>{" "}
              emails will be sent
              <span className="text-gray-400 ml-2">
                (from {stats.contacts.eligible} contacts with consent)
              </span>
            </p>
            <p className="text-sm text-gray-400">
              {stats.contacts.percentage}% of {stats.contacts.total} total
              contacts have marketing consent • {stats.emails.total} total
              emails in database
            </p>
          </div>

          {/* Batch Info Alert */}
          {stats.emails.eligible > CAMPAIGN_DAILY_LIMIT && (
            <div className="bg-blue-900/20 border border-blue-500/30 p-4 rounded-lg font-inter">
              <div className="flex items-start gap-3">
                <span className="text-2xl">📬</span>
                <div>
                  <h3 className="text-blue-400 font-semibold mb-1">
                    Batch Campaign Mode
                  </h3>
                  <p className="text-sm text-gray-300 mb-2">
                    {`You have ${stats.emails.eligible} emails to send. A campaign can send up to ${CAMPAIGN_DAILY_LIMIT} emails a day: Resend allows ${DAILY_LIMIT}, and ${TRANSACTIONAL_RESERVE} stay free for quotes, invoices and notices. Your campaign will go out in batches:`}
                  </p>
                  <ul className="text-sm text-gray-400 space-y-1 ml-4">
                    <li>
                      {`• First batch: up to ${CAMPAIGN_DAILY_LIMIT} emails now (fewer if other emails already went out today)`}
                    </li>
                    <li>
                      {`• Then at least ${stats.emails.eligible - CAMPAIGN_DAILY_LIMIT} more emails, in ${moreBatches} or more daily ${moreBatches === 1 ? "batch" : "batches"}`}
                    </li>
                    <li>• One batch per day: the limit resets at midnight UTC</li>
                    <li>• Track progress in Campaign History below</li>
                  </ul>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Form (sin cambios) */}
        <div className="space-y-6">
          {/* Subject */}
          <div>
            <label className="block text-sm font-medium text-gray-300 mb-2 font-inter">
              Subject Line
            </label>
            <input
              type="text"
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
              placeholder="Your amazing subject line…"
              className="w-full p-3 bg-gray-800 text-white rounded-lg border border-gray-700 focus:border-gold focus:outline-hidden font-inter"
            />
          </div>

          {/* Image Upload */}
          <div>
            <label className="block text-sm font-medium text-gray-300 mb-2 font-inter">
              Add Image (Optional)
            </label>
            <div className="flex gap-3 items-start">
              <input
                type="file"
                accept="image/*"
                onChange={handleImageUpload}
                className="flex-1 min-w-0 p-3 bg-gray-800 text-white rounded-lg border border-gray-700 focus:border-gold focus:outline-hidden font-inter file:mr-4 file:py-2 file:px-4 file:rounded-lg file:border-0 file:bg-gold file:text-black file:font-semibold hover:file:bg-gold/90"
              />
              {imageBase64 && (
                <button
                  onClick={insertImage}
                  className="px-4 py-3 bg-gold text-black rounded-lg font-semibold hover:bg-gold/90 transition-colors whitespace-nowrap"
                >
                  Insert Image
                </button>
              )}
            </div>
            <p className="text-xs text-gray-500 mt-1 font-inter">
              Max 500KB • Image will be embedded as base64 in the email
            </p>
            {imageBase64 && (
              <div className="mt-3 p-3 bg-gray-800 rounded-lg">
                <p className="text-sm text-gray-400 mb-2">Preview:</p>
                <Image
                  src={imageBase64}
                  alt="Preview"
                  className="max-w-xs rounded-lg"
                />
              </div>
            )}
          </div>

          {/* Content */}
          <div>
            <label className="block text-sm font-medium text-gray-300 mb-2 font-inter">
              Email Content (HTML)
            </label>
            <textarea
              value={content}
              onChange={(e) => setContent(e.target.value)}
              placeholder="<h1>Your email content here…</h1>..."
              rows={12}
              className="w-full p-3 bg-gray-800 text-white rounded-lg border border-gray-700 focus:border-gold focus:outline-hidden font-mono text-sm"
            />
          </div>

          {/* Test Mode Toggle */}
          <div className="flex items-center space-x-3">
            <input
              type="checkbox"
              id="testMode"
              checked={testMode}
              onChange={(e) => setTestMode(e.target.checked)}
              className="w-5 h-5 bg-gray-800 border-gray-700 text-gold rounded-sm focus:ring-gold"
            />
            <label htmlFor="testMode" className="text-white font-inter">
              Test Mode
              <span className="text-gray-400 text-sm ml-2">
                (Sends one copy to the admin inbox only, never to contacts)
              </span>
            </label>
          </div>

          {/* Result Message */}
          {result && (
            <div
              className={`p-4 rounded-lg font-inter ${
                result.success
                  ? "bg-green-900/50 text-green-400"
                  : "bg-red-900/50 text-red-400"
              }`}
            >
              {result.message}
            </div>
          )}

          {/* Actions */}
          <div className="flex gap-4 flex-wrap">
            <button
              onClick={handleSend}
              disabled={loading}
              className={`flex-1 min-w-[200px] py-3 rounded-lg font-semibold transition-colors font-inter ${
                testMode
                  ? "bg-blue-500 hover:bg-blue-600 text-white"
                  : "bg-gold hover:bg-gold/90 text-black"
              } ${loading ? "opacity-50 cursor-not-allowed" : ""}`}
            >
              {loading
                ? "Sending…"
                : testMode
                  ? "Send Test Email"
                  : "Send Campaign"}
            </button>

            <button
              onClick={() => setShowPreview(!showPreview)}
              className="px-6 py-3 bg-purple-600 hover:bg-purple-700 text-white rounded-lg transition-colors font-inter"
            >
              {showPreview ? "Hide Preview" : "Show Preview"}
            </button>

            <button
              onClick={useTemplate}
              className="px-6 py-3 border border-gold/50 text-gold rounded-lg hover:bg-gold/10 transition-colors font-inter"
            >
              🎃 Halloween Template
            </button>

            <button
              onClick={useWhyWebsiteTemplateES}
              className="px-6 py-3 bg-linear-to-r from-blue-600 to-blue-800 text-white rounded-lg hover:from-blue-700 hover:to-blue-900 transition-all font-inter font-semibold"
            >
              🌐 Why Website (ES)
            </button>

            <button
              onClick={useWhyWebsiteTemplateEN}
              className="px-6 py-3 bg-linear-to-r from-purple-600 to-purple-800 text-white rounded-lg hover:from-purple-700 hover:to-purple-900 transition-all font-inter font-semibold"
            >
              🌐 Why Website (EN)
            </button>
          </div>
        </div>

        {/* Email Preview */}
        {showPreview && content && (
          <div className="mt-8 p-6 bg-gray-800/50 rounded-lg">
            <div className="flex justify-between items-center mb-4">
              <h3 className="text-2xl text-gold font-iceland">
                Email Preview
              </h3>
              <button
                onClick={() => setShowPreview(false)}
                className="text-gray-400 hover:text-white transition-colors"
              >
                ✕
              </button>
            </div>

            <div className="bg-white rounded-lg overflow-hidden">
              {/* Desktop Preview */}
              <div className="border-b-2 border-gray-200 p-4">
                <p className="text-sm text-gray-600 font-inter mb-2">
                  Desktop Preview (600px max-width)
                </p>
                <div className="bg-gray-100 p-4 rounded-lg overflow-auto max-h-[600px]">
                  <div
                    dangerouslySetInnerHTML={{ __html: content }}
                    className="mx-auto"
                    style={{ maxWidth: "600px" }}
                  />
                </div>
              </div>

              {/* Mobile Preview */}
              <div className="p-4">
                <p className="text-sm text-gray-600 font-inter mb-2">
                  Mobile Preview (375px width)
                </p>
                <div className="bg-gray-100 p-4 rounded-lg overflow-auto max-h-[600px] flex justify-center">
                  <div
                    dangerouslySetInnerHTML={{ __html: content }}
                    style={{ width: "375px" }}
                  />
                </div>
              </div>
            </div>

            <p className="text-sm text-gray-400 mt-4 font-inter text-center">
              💡 This preview shows how your email will look on desktop and
              mobile devices
            </p>
          </div>
        )}

        {/* Campaigns List */}
        <div className="mt-8">
          <button
            onClick={() => setShowCampaigns(!showCampaigns)}
            className="w-full py-3 px-4 bg-gray-800/50 hover:bg-gray-800 text-white rounded-lg transition-colors font-inter flex items-center justify-between"
          >
            <span className="font-semibold">
              📧 View Campaign History ({campaigns.length})
            </span>
            <span>{showCampaigns ? "▼" : "▶"}</span>
          </button>

          {showCampaigns && campaigns.length > 0 && (
            <div className="mt-4 space-y-4 font-inter">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="text-sm text-gray-400 min-w-0 flex-1 basis-64">
                  Delivered, bounced and spam complaints come from Resend. They are checked before every batch.
                </p>
                <button
                  onClick={handleCheckDelivery}
                  disabled={loading}
                  className="px-4 py-2 border border-gold/50 text-gold rounded-lg text-sm font-semibold hover:bg-gold/10 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  {loading ? "Checking…" : "Check delivery results"}
                </button>
              </div>
              {deliveryNotice ? (
                <p
                  role={deliveryNotice.success ? "status" : "alert"}
                  className={`p-3 rounded-lg text-sm ${
                    deliveryNotice.success
                      ? "bg-green-900/20 border border-green-500/30 text-green-300"
                      : "bg-red-900/20 border border-red-500/30 text-red-300"
                  }`}
                >
                  {deliveryNotice.message}
                </p>
              ) : null}
              {campaigns.map((campaign) => {
                const progress = Math.round(
                  (campaign.emailsSent / campaign.totalEmails) * 100
                );
                const isCompleted = campaign.status === "completed";
                const isInProgress = campaign.status === "in_progress";

                // Same rule as the server: one batch per UTC day, so the
                // next one opens at midnight UTC, not 24 hours later
                const now = new Date();
                const lastBatch = campaign.lastBatchSentAt ? new Date(campaign.lastBatchSentAt) : null;
                const canSendNext = !isInProgress || canSendNextCampaignBatch(lastBatch, now);
                const minutesRemaining = lastBatch
                  ? Math.max(0, Math.ceil((nextQuotaReset(lastBatch).getTime() - now.getTime()) / 60000))
                  : 0;

                const notice = campaignNotice?.campaignId === campaign.id ? campaignNotice : null;
                const askingToConfirm = notice?.needsBounceConfirmation === true;
                const lastBatchOverLimit = isInProgress && !!campaign.lastBatch && isOverBounceLimit(campaign.lastBatch);

                return (
                  <div
                    key={campaign.id}
                    className="p-4 bg-gray-800/30 rounded-lg border border-gray-700"
                  >
                    <div className="flex justify-between items-start mb-3">
                      <div className="flex-1">
                        <h4 className="text-white font-semibold font-inter">
                          {campaign.subject}
                        </h4>
                        <p className="text-sm text-gray-400 mt-1">
                          Created:{" "}
                          {formatDateTime(campaign.createdAt)}
                        </p>
                      </div>
                      <span
                        className={`px-3 py-1 rounded-full text-xs font-semibold ${
                          isCompleted
                            ? "bg-green-900/50 text-green-400"
                            : isInProgress
                              ? "bg-blue-900/50 text-blue-400"
                              : "bg-gray-700 text-gray-300"
                        }`}
                      >
                        {campaign.status.toUpperCase()}
                      </span>
                    </div>

                    {/* Progress Bar */}
                    <div className="mb-3">
                      <div className="flex justify-between text-sm mb-1">
                        <span className="text-gray-400">Progress</span>
                        <span className="text-white font-semibold">
                          {campaign.emailsSent} / {campaign.totalEmails} (
                          {progress}%)
                        </span>
                      </div>
                      <div className="w-full bg-gray-700 rounded-full h-2">
                        <div
                          className={`h-2 rounded-full transition-all ${
                            isCompleted ? "bg-green-500" : "bg-gold"
                          }`}
                          style={{ width: `${progress}%` }}
                        ></div>
                      </div>
                    </div>

                    <CampaignDeliveryResults campaign={campaign} />

                    {lastBatchOverLimit && campaign.lastBatch && !askingToConfirm ? (
                      <p className="mb-3 p-3 rounded-lg text-sm bg-red-900/20 border border-red-500/30 text-red-300">
                        {`High bounce rate: ${campaign.lastBatch.bounced} of the ${deliveryTotal(campaign.lastBatch)} emails in the last batch bounced (${formatRate(bounceRate(campaign.lastBatch))}; the limit is ${formatRate(BOUNCE_RATE_LIMIT)}). The next batch will ask you to confirm.`}
                      </p>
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
                              onClick={() => handleContinueCampaign(campaign.id, true)}
                              disabled={loading}
                              className="px-4 py-2 bg-red-600 hover:bg-red-500 text-white rounded-lg font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white disabled:opacity-50 disabled:cursor-not-allowed"
                            >
                              {loading ? "Sending…" : "Send the next batch anyway"}
                            </button>
                            <button
                              onClick={() => setCampaignNotice(null)}
                              disabled={loading}
                              className="px-4 py-2 border border-gray-500 text-gray-200 rounded-lg hover:bg-gray-700/50 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white disabled:opacity-50"
                            >
                              Do not send
                            </button>
                          </div>
                        ) : null}
                      </div>
                    ) : null}

                    {/* Continue Button */}
                    {isInProgress && !askingToConfirm && (
                      <div className="mt-3">
                        {canSendNext ? (
                          <button
                            onClick={() => handleContinueCampaign(campaign.id)}
                            disabled={loading}
                            className="w-full py-2 bg-gold hover:bg-gold/90 text-black rounded-lg font-semibold transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                          >
                            {`Continue Campaign (send up to ${CAMPAIGN_DAILY_LIMIT} more emails)`}
                          </button>
                        ) : (
                          <div className="text-center text-sm text-gray-400 py-2 bg-gray-700/30 rounded-lg">
                            {`⏰ Next batch available in ${Math.floor(minutesRemaining / 60)}h ${minutesRemaining % 60}m (midnight UTC)`}
                            <br />
                            <span className="text-xs">
                              {`(One batch per day, up to ${CAMPAIGN_DAILY_LIMIT} campaign emails)`}
                            </span>
                          </div>
                        )}
                      </div>
                    )}

                    {isCompleted && (
                      <div className="mt-3 text-center text-sm text-green-400 py-2 bg-green-900/20 rounded-lg">
                        ✓ Campaign completed successfully
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {showCampaigns && campaigns.length === 0 && (
            <div className="mt-4 p-6 bg-gray-800/30 rounded-lg text-center text-gray-400">
              No campaigns yet. Create your first campaign above!
            </div>
          )}
        </div>

        {/* Tips */}
        <div className="mt-8 p-4 bg-gray-800/30 rounded-lg">
          <h3 className="text-gold font-semibold mb-2 font-inter">
            💡 Pro Tips:
          </h3>
          <ul className="text-sm text-gray-400 space-y-1 font-inter">
            <li>
              {`• Campaigns pause when the day's ${CAMPAIGN_DAILY_LIMIT} campaign emails are used (${TRANSACTIONAL_RESERVE} of Resend's ${DAILY_LIMIT} stay free for quotes, invoices and notices)`}
            </li>
            <li>• Continue the next day: the limit resets at midnight UTC</li>
            <li>
              • Before every batch the site asks Resend what happened to earlier emails: addresses that bounced for
              good or reported spam get no more campaigns
            </li>
            <li>{`• Replies to a campaign arrive at ${COMPANY.contactEmail}`}</li>
            <li>• Always test before sending to all contacts</li>
            <li>• Keep subject lines under 50 characters</li>
          </ul>
        </div>
      </div>
    </div>
  );
}
