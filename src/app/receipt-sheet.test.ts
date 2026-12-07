import { describe, expect, it } from '@guchho/test'

import type { Receipt } from '../db/types.ts'
import { buildPrintableReceipt, type PrintableReceipt } from '../domain/print.ts'
import { FakeDocument, FakeElement, FakeWindow } from '../test/fake-dom.ts'

import { renderReceiptSheet } from './receipt-sheet.ts'

function printable(): PrintableReceipt {
  return {
    business: {
      name: 'Asha Traders',
      address: '',
      phone: '',
      email: '',
      logo: '',
    },
    receiptNumber: 'PN-2026-0001',
    receiptDate: '2026-11-03',
    status: 'Paid',
    category: 'Rent',
    customerName: 'Asha Rao',
    customerPhone: '9876543210',
    customerEmail: 'asha@example.com',
    customerAddress: '42 River Lane',
    propertyName: '',
    propertyType: '',
    paymentMethod: 'UPI',
    referenceLabel: '',
    referenceNumber: '',
    description: '',
    notes: '',
    details: [],
    items: [],
    subtotalPaise: 125050,
    discountPaise: 0,
    totalPaise: 125050,
    amountWords: 'One Thousand Two Hundred Fifty Rupees and Fifty Paise Only',
  }
}

function collectText(element: FakeElement): string {
  return [element.textContent, ...element.children.map(collectText)].join(' ')
}

function findByClass(root: FakeElement, name: string): FakeElement | null {
  if (root.className.split(/\s+/).includes(name)) {
    return root
  }

  for (const child of root.children) {
    const found = findByClass(child, name)

    if (found) {
      return found
    }
  }

  return null
}

describe('receipt sheet', () => {
  it('places the QR beside the authorised signatory', () => {
    const document = new FakeDocument(new FakeWindow())
    const sheet = renderReceiptSheet(
      document as unknown as Document,
      printable(),
      {
        qr: {
          svg: '<svg viewBox="0 0 1 1"></svg>',
          link: 'https://example.com/?p=test#k=test',
        },
      },
    ) as unknown as FakeElement
    const signatureRow = findByClass(
      sheet,
      'receipt-sheet-signature-row',
    )
    const qr = findByClass(sheet, 'receipt-sheet-qr')
    const qrGraphic = findByClass(sheet, 'receipt-sheet-qr-code')
    const signature = findByClass(sheet, 'receipt-sheet-signature')

    expect(signatureRow?.children).toEqual([qr, signature])
    expect(
      (qrGraphic as unknown as { innerHTML?: string } | undefined)
        ?.innerHTML ?? '',
    ).toContain('<svg')
    expect(collectText(sheet)).toContain('Authorised Signatory')
  })

  it('shows the monthly rent, TDS deduction, and net amount received', () => {
    const document = new FakeDocument(new FakeWindow())
    const sheet = renderReceiptSheet(
      document as unknown as Document,
      {
        ...printable(),
        subtotalPaise: 3870000,
        totalPaise: 3870000,
        rentBilling: {
          monthlyPaise: 4300000,
          billingPeriod: 'Monthly',
          billingMonths: 1,
          grossPaise: 4300000,
          ratePercent: 10,
          tdsPaise: 430000,
          netPaise: 3870000,
        },
      },
    ) as unknown as FakeElement
    const text = collectText(sheet)

    expect(text).toContain('Monthly Rent')
    expect(text).toContain('TDS Deducted @ 10%')
    expect(text).toContain('Net Amount Received')
  })

  it('shows the billing period and total rent for multi-month receipts', () => {
    const document = new FakeDocument(new FakeWindow())
    const sheet = renderReceiptSheet(
      document as unknown as Document,
      {
        ...printable(),
        subtotalPaise: 3000000,
        totalPaise: 3000000,
        rentBilling: {
          monthlyPaise: 1000000,
          billingPeriod: 'Quarterly',
          billingMonths: 3,
          grossPaise: 3000000,
          ratePercent: null,
          tdsPaise: 0,
          netPaise: 3000000,
        },
      },
    ) as unknown as FakeElement
    const text = collectText(sheet)

    expect(text).toContain('Monthly Rent')
    expect(text).toContain('Billing Period')
    expect(text).toContain('Quarterly (3 months)')
    expect(text).toContain('Total Rent')
    expect(text).toContain('Net Amount Received')
  })

  it('shows the net amount for a stored rent TDS receipt', () => {
    const receipt: Receipt = {
      id: 'r1',
      receiptNumber: 'PN-2026-0006',
      receiptType: 'rent',
      customerId: null,
      customerName: null,
      propertyId: null,
      propertyName: null,
      receiptDate: '2026-12-01',
      paymentPeriod: 'December 2026',
      amountPaise: 3870000,
      paymentMethod: 'bank-transfer',
      status: 'paid',
      referenceNumber: '2078882324',
      description: null,
      notes: null,
      createdAt: '2026-12-01T00:00:00.000Z',
      updatedAt: '2026-12-01T00:00:00.000Z',
      details: [
        { fieldKey: 'tdsRate', fieldValue: '10' },
        { fieldKey: 'monthlyRent', fieldValue: '43000.00' },
        { fieldKey: 'billingPeriod', fieldValue: 'monthly' },
        { fieldKey: 'billingMonths', fieldValue: '1' },
        { fieldKey: 'grossRent', fieldValue: '43000.00' },
        { fieldKey: 'tdsAmount', fieldValue: '4300.00' },
      ],
      items: [],
    }
    const document = new FakeDocument(new FakeWindow())
    const sheet = renderReceiptSheet(
      document as unknown as Document,
      buildPrintableReceipt(receipt, {
        name: 'Asha Traders',
        address: '',
        phone: '',
        email: '',
        logo: '',
      }),
    ) as unknown as FakeElement
    const text = collectText(sheet)

    expect(text).toContain('Monthly Rent')
    expect(text).toContain('TDS Deducted @ 10%')
    expect(text).toContain('Net Amount Received')
    expect(text).toContain('₹38,700.00')
  })

  it('shows the net amount for a legacy rent TDS receipt without billing details', () => {
    const receipt: Receipt = {
      id: 'r2',
      receiptNumber: 'PN-2026-0007',
      receiptType: 'rent',
      customerId: null,
      customerName: null,
      propertyId: null,
      propertyName: null,
      receiptDate: '2026-12-01',
      paymentPeriod: 'December 2026',
      amountPaise: 3870000,
      paymentMethod: 'bank-transfer',
      status: 'paid',
      referenceNumber: '2078882324',
      description: null,
      notes: null,
      createdAt: '2026-12-01T00:00:00.000Z',
      updatedAt: '2026-12-01T00:00:00.000Z',
      details: [
        { fieldKey: 'tdsRate', fieldValue: '10' },
        { fieldKey: 'grossRent', fieldValue: '43000.00' },
        { fieldKey: 'tdsAmount', fieldValue: '4300.00' },
      ],
      items: [],
    }
    const document = new FakeDocument(new FakeWindow())
    const sheet = renderReceiptSheet(
      document as unknown as Document,
      buildPrintableReceipt(receipt, {
        name: 'Asha Traders',
        address: '',
        phone: '',
        email: '',
        logo: '',
      }),
    ) as unknown as FakeElement
    const text = collectText(sheet)

    expect(text).toContain('Net Amount Received')
    expect(text).toContain('₹38,700.00')
  })

  it('shows the customer address, mobile, and email in the receiver box', () => {
    const document = new FakeDocument(new FakeWindow())
    const sheet = renderReceiptSheet(
      document as unknown as Document,
      printable(),
    ) as unknown as FakeElement
    const text = collectText(sheet)

    expect(text).toContain('Received From')
    expect(text).toContain('42 River Lane · 9876543210 · asha@example.com')
    expect(text).toContain('Asha Traders')
  })
})
