-- CreateEnum
CREATE TYPE "InvoiceEmailStatus" AS ENUM ('pending', 'sent', 'failed');

-- AlterTable
ALTER TABLE "Invoice" ADD COLUMN     "emailError" TEXT,
ADD COLUMN     "emailStatus" "InvoiceEmailStatus",
ADD COLUMN     "emailStatusAt" TIMESTAMP(3),
ADD COLUMN     "emailedAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "Payment" ADD COLUMN     "disputeLostAmount" INTEGER NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "ManualRefund" (
    "id" TEXT NOT NULL,
    "paymentId" TEXT NOT NULL,
    "amount" INTEGER NOT NULL,
    "refundedOn" TIMESTAMP(3) NOT NULL,
    "stripeTaxReversalId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ManualRefund_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ManualRefund_stripeTaxReversalId_key" ON "ManualRefund"("stripeTaxReversalId");

-- CreateIndex
CREATE INDEX "ManualRefund_paymentId_idx" ON "ManualRefund"("paymentId");

-- AddForeignKey
ALTER TABLE "ManualRefund" ADD CONSTRAINT "ManualRefund_paymentId_fkey" FOREIGN KEY ("paymentId") REFERENCES "Payment"("id") ON DELETE CASCADE ON UPDATE CASCADE;
