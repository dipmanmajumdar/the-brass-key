export const ID_TYPES = [
  { v: "AADHAAR", l: "Aadhaar", example: "1234 5678 9012", hint: "12 digits" },
  { v: "PASSPORT", l: "Passport", example: "K1234567", hint: "6–9 letters or digits" },
  { v: "DRIVING_LICENCE", l: "Driving licence", example: "WB0120190012345", hint: "8–20 letters or digits" },
  { v: "VOTER_ID", l: "Voter ID", example: "ABC1234567", hint: "3 letters, then 7 digits" },
  { v: "PAN", l: "PAN card", example: "ABCDE1234F", hint: "5 letters, 4 digits, 1 letter" },
];

export const idFormat = (type?: string | null) => ID_TYPES.find((t) => t.v === type);

export const SERVICE_TYPES = [
  { v: "EXTRA_TOWELS", l: "Extra towels" },
  { v: "EXTRA_AMENITIES", l: "Special amenities" },
  { v: "ROOM_CLEANING", l: "Room cleaning" },
  { v: "LAUNDRY", l: "Laundry" },
  { v: "WAKE_UP_CALL", l: "Wake-up call" },
  { v: "TRANSPORT", l: "Transport assistance" },
  { v: "ROOM_SERVICE", l: "In-room dining assistance" },
  { v: "REPAIR", l: "Something needs fixing" },
  { v: "OTHER", l: "Other request" },
];

export const TICKET_CATEGORIES = ["ROOM", "SERVICE", "BILLING", "PAYMENT", "HOUSEKEEPING", "OTHER"];
export const PRIORITIES = ["LOW", "NORMAL", "HIGH", "URGENT"];
