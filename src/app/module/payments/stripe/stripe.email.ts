import config from "../../../config";
import { prisma } from "../../../lib/prisma";
import { sendEmail } from "../../../utils/email.service";

export type PaymentEmailStatus = "PAID" | "PENDING" | "FAILED";

export interface IPaymentEmailInput {
  to: string;
  userName: string;
  status: PaymentEmailStatus;
  planName: string;
  amountCents: number;
  currency: string;
  invoiceNumber: string;
  invoiceDate: Date;
  periodEnd?: Date | null;
  hostedInvoiceUrl?: string | null;
  invoicePdfUrl?: string | null;
}

export interface ISendInvoiceEmailParams {
  userId: string;
  status: PaymentEmailStatus;
  dedupeKey: string;
  planName: string;
  amountCents: number;
  currency: string;
  invoiceNumber: string;
  invoiceDate: Date;
  periodEnd?: Date | null;
  hostedInvoiceUrl?: string | null;
  invoicePdfUrl?: string | null;
}

const STATUS_STYLE: Record<
  PaymentEmailStatus,
  {
    subjectPrefix: string;
    heading: string;
    statusText: string;
    intro: (planName: string) => string;
    primaryCtaLabel: string;
  }
> = {
  PAID: {
    subjectPrefix: "Payment Confirmed & Invoice",
    heading: "Payment Successful",
    statusText: "Paid",
    intro: (planName) =>
      `Thank you! Your payment for the ${planName} plan has been received and your subscription is active.`,
    primaryCtaLabel: "View Invoice",
  },
  PENDING: {
    subjectPrefix: "Payment Pending",
    heading: "Payment Pending",
    statusText: "Pending",
    intro: (planName) =>
      `Your payment for the ${planName} plan is currently pending. Complete or review the payment using the link below.`,
    primaryCtaLabel: "Complete / Check Payment",
  },
  FAILED: {
    subjectPrefix: "Payment Failed",
    heading: "Payment Could Not Be Completed",
    statusText: "Failed",
    intro: (planName) =>
      `We could not process your payment for the ${planName} plan. Please update your payment method or retry the invoice.`,
    primaryCtaLabel: "Retry Payment",
  },
};

const escapeHtml = (value: string): string =>
  value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");

const isSafeUrl = (value: string | null | undefined): value is string => {
  if (!value) return false;
  try {
    const parsed = new URL(value);
    if (parsed.protocol === "https:") return true;
    return (
      config.env !== "production" &&
      parsed.protocol === "http:" &&
      (parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1")
    );
  } catch {
    return false;
  }
};

const getPrimaryBillingUrl = (): string => {
  const firstOrigin = (config.app_url || "http://localhost:3050")
    .split(",")
    .map((origin) => origin.trim())
    .find(Boolean);
  return `${(firstOrigin || "http://localhost:3050").replace(/\/+$/, "")}/user/billing`;
};

const formatCurrency = (amountCents: number, currency: string): string => {
  const code = (currency || "USD").toUpperCase();
  const amount = amountCents / 100;
  try {
    return new Intl.NumberFormat("en-US", {
      style: "currency",
      currency: code,
    }).format(amount);
  } catch {
    return `${code} ${amount.toFixed(2)}`;
  }
};

const formatDate = (date: Date): string =>
  new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  }).format(date);

export const sendPaymentEmail = async (input: IPaymentEmailInput) => {
  const style = STATUS_STYLE[input.status];
  const amountText = formatCurrency(input.amountCents, input.currency);
  const dateText = formatDate(input.invoiceDate);
  const renewalText = input.periodEnd ? formatDate(input.periodEnd) : null;
  const billingUrl = getPrimaryBillingUrl();
  const primaryUrl = isSafeUrl(input.hostedInvoiceUrl)
    ? input.hostedInvoiceUrl
    : billingUrl;
  const pdfUrl = isSafeUrl(input.invoicePdfUrl) ? input.invoicePdfUrl : null;

  const subject = `BuildFast - ${style.subjectPrefix} (${input.invoiceNumber})`;

  const textLines = [
    `Hi ${input.userName},`,
    "",
    style.intro(input.planName),
    "",
    `Status: ${style.statusText}`,
    `Invoice: ${input.invoiceNumber}`,
    `Plan: ${input.planName}`,
    `Amount: ${amountText}`,
    `Date: ${dateText}`,
    ...(renewalText && input.status === "PAID"
      ? [`Next Renewal: ${renewalText}`]
      : []),
    "",
    `${style.primaryCtaLabel}: ${primaryUrl}`,
    ...(pdfUrl ? [`Download PDF Invoice: ${pdfUrl}`] : []),
    `Billing Dashboard: ${billingUrl}`,
  ];
  const text = textLines.join("\n");

  const safeName = escapeHtml(input.userName);
  const safePlan = escapeHtml(input.planName);
  const safeInvoice = escapeHtml(input.invoiceNumber);
  const safeAmount = escapeHtml(amountText);
  const safeDate = escapeHtml(dateText);
  const safePrimaryUrl = escapeHtml(primaryUrl);
  const safeBillingUrl = escapeHtml(billingUrl);
  const safePdfUrl = pdfUrl ? escapeHtml(pdfUrl) : null;

  const renewalRow =
    renewalText && input.status === "PAID"
      ? `<tr>
          <td style="padding: 10px 16px; color: #6b7280; font-size: 14px; border-top: 1px solid #e5e7eb;">Next Renewal</td>
          <td style="padding: 10px 16px; color: #111827; font-size: 14px; font-weight: 500; text-align: right; border-top: 1px solid #e5e7eb;">${escapeHtml(renewalText)}</td>
        </tr>`
      : "";

  const pdfButton = safePdfUrl
    ? `<a href="${safePdfUrl}" style="display: inline-block; margin-left: 8px; padding: 10px 18px; font-size: 14px; font-weight: 600; color: #111827; background-color: #ffffff; border: 1px solid #d1d5db; border-radius: 8px; text-decoration: none;">Download PDF</a>`
    : "";

  const html = `
    <div style="font-family: Arial, sans-serif; max-width: 540px; margin: 0 auto; padding: 28px; border: 1px solid #e5e7eb; border-radius: 12px; background-color: #ffffff;">
      <div style="text-align: center; margin-bottom: 20px;">
        <h2 style="color: #111827; margin: 0 0 8px; font-size: 22px;">${escapeHtml(style.heading)}</h2>
        <p style="font-size: 14px; color: #4b5563; line-height: 1.6; margin: 0;">
          Hi ${safeName}, ${escapeHtml(style.intro(input.planName))}
        </p>
      </div>

      <table style="width: 100%; border-collapse: collapse; margin: 24px 0; background-color: #f9fafb; border: 1px solid #e5e7eb; border-radius: 8px;">
        <tbody>
          <tr>
            <td style="padding: 10px 16px; color: #6b7280; font-size: 14px;">Invoice</td>
            <td style="padding: 10px 16px; color: #111827; font-size: 14px; font-weight: 600; text-align: right;">${safeInvoice}</td>
          </tr>
          <tr>
            <td style="padding: 10px 16px; color: #6b7280; font-size: 14px; border-top: 1px solid #e5e7eb;">Plan</td>
            <td style="padding: 10px 16px; color: #111827; font-size: 14px; font-weight: 500; text-align: right; border-top: 1px solid #e5e7eb;">${safePlan}</td>
          </tr>
          <tr>
            <td style="padding: 10px 16px; color: #6b7280; font-size: 14px; border-top: 1px solid #e5e7eb;">Date</td>
            <td style="padding: 10px 16px; color: #111827; font-size: 14px; font-weight: 500; text-align: right; border-top: 1px solid #e5e7eb;">${safeDate}</td>
          </tr>
          ${renewalRow}
          <tr>
            <td style="padding: 12px 16px; color: #111827; font-size: 15px; font-weight: 600; border-top: 1px solid #d1d5db;">Amount</td>
            <td style="padding: 12px 16px; color: #111827; font-size: 16px; font-weight: 700; text-align: right; border-top: 1px solid #d1d5db;">${safeAmount}</td>
          </tr>
        </tbody>
      </table>

      <div style="text-align: center; margin: 24px 0 16px;">
        <a href="${safePrimaryUrl}" style="display: inline-block; padding: 10px 20px; font-size: 14px; font-weight: 600; color: #ffffff; background-color: #111827; border-radius: 8px; text-decoration: none;">
          ${escapeHtml(style.primaryCtaLabel)}
        </a>
        ${pdfButton}
      </div>

      <hr style="border: none; border-top: 1px solid #f3f4f6; margin: 20px 0;" />
      <p style="font-size: 12px; color: #9ca3af; text-align: center; margin: 0;">
        You can manage your subscription anytime in your
        <a href="${safeBillingUrl}" style="color: #4b5563; text-decoration: underline;">BuildFast Billing Dashboard</a>.
      </p>
    </div>
  `;

  return sendEmail({ to: input.to, subject, text, html });
};

const EMAIL_CLAIM_FIELD: Record<
  PaymentEmailStatus,
  | "lastPaidEmailInvoiceId"
  | "lastPendingEmailInvoiceId"
  | "lastFailedEmailInvoiceId"
> = {
  PAID: "lastPaidEmailInvoiceId",
  PENDING: "lastPendingEmailInvoiceId",
  FAILED: "lastFailedEmailInvoiceId",
};

export const sendInvoiceEmailIfNeeded = async (
  params: ISendInvoiceEmailParams
): Promise<boolean> => {
  const claimField = EMAIL_CLAIM_FIELD[params.status];

  const claimed = await prisma.subscription.updateMany({
    where: {
      userId: params.userId,
      OR: [{ [claimField]: null }, { [claimField]: { not: params.dedupeKey } }],
    },
    data: {
      [claimField]: params.dedupeKey,
    },
  });

  if (claimed.count === 0) {
    return false;
  }

  try {
    const user = await prisma.user.findUnique({
      where: { id: params.userId },
      select: { name: true, email: true },
    });

    if (!user) {
      await prisma.subscription.updateMany({
        where: { userId: params.userId, [claimField]: params.dedupeKey },
        data: { [claimField]: null },
      });
      return false;
    }

    await sendPaymentEmail({
      to: user.email,
      userName: user.name,
      status: params.status,
      planName: params.planName,
      amountCents: params.amountCents,
      currency: params.currency,
      invoiceNumber: params.invoiceNumber,
      invoiceDate: params.invoiceDate,
      periodEnd: params.periodEnd,
      hostedInvoiceUrl: params.hostedInvoiceUrl,
      invoicePdfUrl: params.invoicePdfUrl,
    });

    return true;
  } catch {
    // Release the claim so a subsequent webhook retry can deliver the email.
    await prisma.subscription.updateMany({
      where: { userId: params.userId, [claimField]: params.dedupeKey },
      data: { [claimField]: null },
    });
    console.error(`Failed to send ${params.status} payment email.`);
    return false;
  }
};
