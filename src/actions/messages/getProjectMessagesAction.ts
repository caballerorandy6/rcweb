"use server";

import { prisma } from "@/lib/prisma";
import { requireClient } from "@/lib/authGuard";
import type { ClientMessage } from "@/types/message";
import type { ActionResult } from "@/types/common";

export async function getProjectMessagesAction(
  projectCode: string
): Promise<ActionResult<{ messages: ClientMessage[] }>> {
  const client = await requireClient();

  if (!client.authorized) {
    return { success: false, error: client.error };
  }

  const payment = await prisma.payment.findFirst({
    where: { projectCode: projectCode.toUpperCase(), clientId: client.userId },
  });

  if (!payment) {
    return { success: false, error: "Project not found" };
  }

  const messages = await prisma.projectMessage.findMany({
    where: { paymentId: payment.id },
    include: { attachments: true },
    orderBy: { createdAt: "asc" },
  });

  const mappedMessages: ClientMessage[] = messages.map((m) => ({
    id: m.id,
    message: m.message,
    senderType: m.senderType as "client" | "admin",
    senderName: m.senderName,
    senderEmail: m.senderEmail,
    isRead: m.isRead,
    readAt: m.readAt?.toISOString() || null,
    createdAt: m.createdAt.toISOString(),
    updatedAt: m.updatedAt.toISOString(),
    attachments: m.attachments.map((att) => ({
      id: att.id,
      fileName: att.fileName,
      fileUrl: att.fileUrl,
      fileSize: att.fileSize,
      mimeType: att.mimeType,
    })),
  }));

  // Marcar mensajes del admin como leídos
  const unreadIds = messages
    .filter((m) => m.senderType === "admin" && !m.isRead)
    .map((m) => m.id);

  if (unreadIds.length > 0) {
    await prisma.projectMessage.updateMany({
      where: { id: { in: unreadIds } },
      data: { isRead: true, readAt: new Date() },
    });
  }

  return { success: true, data: { messages: mappedMessages } };
}
