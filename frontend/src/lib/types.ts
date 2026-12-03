export type Role = "GUEST" | "RECEPTIONIST" | "HOUSEKEEPING" | "RESTAURANT" | "MAINTENANCE" | "MANAGER" | "ADMIN";

export type User = {
  id: string;
  fullName: string;
  email: string;
  mobile: string;
  role: Role;
  address: string;
  city: string;
  country: string;
  idType: string | null;
  idNumber: string | null;
  preferences: {
    emailNotifications: boolean;
    smsNotifications: boolean;
    marketing: boolean;
    preferredChannel: "IN_APP" | "EMAIL" | "SMS";
    pillowType?: string;
    dietary?: string;
    floorPreference?: string;
  };
  verificationStatus: "PENDING" | "VERIFIED";
  accountStatus: "ACTIVE" | "INACTIVE" | "BLOCKED";
  lastLoginAt: string | null;
  createdAt: string;
};

export type RoomType = {
  id: number;
  code: string;
  name: string;
  tagline: string;
  description: string;
  baseRate: number;
  capacity: number;
  bedType: string;
  sizeSqm: number;
  view: string;
  amenities: string[];
  images: string[];
  active: boolean;
  rating: { average: number; count: number } | null;
};

export type Availability = RoomType & {
  nights: number;
  averageRate: number;
  roomTotal: number;
  seasonal: string | null;
  available: number;
  fitsParty: boolean;
  bookable: boolean;
};

export type TaxLine = { code: string; name: string; rate: number; calc: string; base: number; amount: number };

export type Quote = {
  roomType: { id: number; name: string; capacity: number };
  nights: number;
  nightly: { date: string; rate: number; label: string }[];
  roomTotal: number;
  extraPersonTotal: number;
  discountLines: { label: string; amount: number }[];
  discountTotal: number;
  taxLines: TaxLine[];
  taxTotal: number;
  grandTotal: number;
  depositRequired: number;
  offer: { id: number; code: string; name: string } | null;
  available: number;
};

export type Reservation = {
  id: string;
  code: string;
  guestId: string;
  roomTypeId: number;
  roomId: number | null;
  checkIn: string;
  checkOut: string;
  nights: number;
  adults: number;
  children: number;
  ratePlan: "FLEXIBLE" | "NON_REFUNDABLE";
  offerId: number | null;
  specialRequests: string;
  nightly: { date: string; rate: number; label: string }[];
  roomTotal: number;
  extraPersonTotal: number;
  discountTotal: number;
  taxTotal: number;
  grandTotal: number;
  depositRequired: number;
  depositPaid: number;
  depositPreference: string;
  status: "CONFIRMED" | "CHECKED_IN" | "CHECKED_OUT" | "CANCELLED" | "NO_SHOW";
  source: string;
  cancellationReason: string | null;
  cancellationFee: number;
  createdAt: string;
  // joined fields
  typeName?: string;
  image?: string | null;
  roomNumber?: string | null;
  guestName?: string;
  guestEmail?: string;
  guestMobile?: string;
};

export type Payment = {
  id: string;
  reference: string;
  purpose: string;
  amount: number;
  method: string;
  instrument: string;
  status: "SUCCESS" | "FAILED";
  failureReason: string | null;
  refundedAmount: number;
  createdAt: string;
  guestName?: string | null;
  reservationCode?: string | null;
};

export type Refund = {
  id: string;
  reference: string;
  paymentId: string;
  amount: number;
  refundType: string;
  reason: string;
  status: "PENDING" | "PROCESSED" | "REJECTED";
  decisionNote: string | null;
  createdAt: string;
  processedAt: string | null;
  paymentReference?: string;
  instrument?: string;
  reservationCode?: string | null;
  guestName?: string | null;
};

export type InvoiceLine = { category: string; description: string; quantity: number; unitPrice: number; amount: number };
export type Invoice = {
  id: string;
  number: string;
  stayId: string;
  reservationId: string;
  lines: InvoiceLine[];
  taxLines: TaxLine[];
  subtotal: number;
  discount: number;
  taxTotal: number;
  total: number;
  amountPaid: number;
  amountRefunded: number;
  balance: number;
  status: "DRAFT" | "ISSUED" | "PAID";
  issuedAt: string | null;
  createdAt: string;
  guestName?: string;
  reservationCode?: string;
  roomNumber?: string;
};

export type Room = {
  id: number;
  number: string;
  floor: number;
  roomTypeId: number;
  status: RoomStatus;
  active: boolean;
  notes: string;
  typeName: string;
  typeCode: string;
  allowedTransitions: RoomStatus[];
  blocks: { id: number; blockType: string; startDate: string; endDate: string; reason: string }[];
  current: { guest: string; check_out: string; code: string; status: string } | null;
};
export type RoomStatus = "VACANT" | "RESERVED" | "OCCUPIED" | "CLEANING" | "INSPECTED" | "OUT_OF_SERVICE" | "BLOCKED";

export type Notification = {
  id: number;
  eventType: string;
  title: string;
  message: string;
  channel: string;
  deliveryStatus: string;
  readAt: string | null;
  createdAt: string;
  relatedType: string | null;
  relatedId: string | null;
};

export type Offer = {
  id: number;
  code: string;
  name: string;
  description: string;
  offerType: string;
  discountType: "PERCENT" | "FIXED";
  discountValue: number;
  validFrom: string;
  validTo: string;
  minNights: number;
  eligibleRoomTypeIds: number[];
  usageLimit: number | null;
  usedCount: number;
  inclusions: string;
  image: string | null;
  active: boolean;
};

export type MenuItem = { id: number; name: string; category: string; description: string; price: number; vegetarian: boolean; available: boolean };

export type Paginated<T> = { items: T[]; total: number; page?: number; pageSize?: number };
