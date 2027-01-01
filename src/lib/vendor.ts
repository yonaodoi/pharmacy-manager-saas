/* The company that built the system - shown in the footer, sign-in screen, reports, receipts and Admin Controls → About. */
import { getAppName } from '@/lib/appName';

export const VENDOR = {
  name: 'Nayotec Solutions',
  email: 'nayotecsolutions@gmail.com',
  website: 'https://nayotecsolutions.com/',
  /** All numbers take calls and WhatsApp. */
  phones: ['+256 778 453 970', '+256 757 138 745', '+256 708 454 929'],
} as const;
export const waLink = (phone: string, text?: string) => `https://wa.me/${phone.replace(/\D/g, '')}${text ? `?text=${encodeURIComponent(text)}` : ''}`;
export const vendorLine = () => `${getAppName()} by ${VENDOR.name} · ${VENDOR.website} · ${VENDOR.email} · Call/WhatsApp ${VENDOR.phones.join(' / ')}`;
export const VENDOR_SHORT = `System by ${VENDOR.name} · Call/WhatsApp ${VENDOR.phones.join(' / ')}`;
