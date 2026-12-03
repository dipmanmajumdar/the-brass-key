import {
  BarChart3, BedDouble, BellRing, BookOpenCheck, ClipboardList, ConciergeBell, FileClock, Gauge, HandPlatter, KeyRound, LayoutGrid,
  MessageSquareWarning, Package, Percent, Receipt, Settings2, ShieldCheck, Sparkles, Star, Tags, Users, UserCog, Wrench,
} from "lucide-react";

export type NavItem = { href: string; label: string; icon: React.ElementType; perms: string[] };
export type NavGroup = { title: string; items: NavItem[] };

export const NAV: NavGroup[] = [
  {
    title: "Operations",
    items: [
      { href: "/console", label: "Overview", icon: Gauge, perms: ["dashboard.view"] },
      { href: "/console/front-desk", label: "Front desk", icon: ConciergeBell, perms: ["frontdesk.operate"] },
      { href: "/console/reservations", label: "Reservations", icon: BookOpenCheck, perms: ["reservations.read", "reservations.manage"] },
      { href: "/console/rooms", label: "Room board", icon: LayoutGrid, perms: ["rooms.status", "rooms.manage", "rooms.block"] },
      { href: "/console/housekeeping", label: "Housekeeping", icon: Sparkles, perms: ["housekeeping.manage", "housekeeping.work"] },
      { href: "/console/services", label: "Guest requests", icon: BellRing, perms: ["services.manage"] },
    ],
  },
  {
    title: "Guests & revenue",
    items: [
      { href: "/console/guests", label: "Guests", icon: Users, perms: ["guests.read"] },
      { href: "/console/billing", label: "Billing & payments", icon: Receipt, perms: ["billing.manage", "payments.process", "refunds.approve"] },
      { href: "/console/restaurant", label: "Restaurant", icon: HandPlatter, perms: ["restaurant.manage"] },
      { href: "/console/offers", label: "Offers & packages", icon: Tags, perms: ["offers.manage"] },
      { href: "/console/reviews", label: "Reviews", icon: Star, perms: ["reviews.moderate"] },
      { href: "/console/complaints", label: "Complaints", icon: MessageSquareWarning, perms: ["tickets.manage"] },
    ],
  },
  {
    title: "Back of house",
    items: [
      { href: "/console/maintenance", label: "Maintenance", icon: Wrench, perms: ["maintenance.report", "maintenance.manage"] },
      { href: "/console/inventory", label: "Inventory", icon: Package, perms: ["inventory.manage"] },
      { href: "/console/room-types", label: "Rooms & rates", icon: BedDouble, perms: ["rooms.manage"] },
      { href: "/console/staff", label: "Staff & shifts", icon: UserCog, perms: ["staff.manage"] },
    ],
  },
  {
    title: "Administration",
    items: [
      { href: "/console/reports", label: "Reports", icon: BarChart3, perms: ["reports.view"] },
      { href: "/console/notifications", label: "Notifications", icon: ClipboardList, perms: ["notifications.send"] },
      { href: "/console/roles", label: "Roles & access", icon: ShieldCheck, perms: ["roles.manage"] },
      { href: "/console/charges", label: "Taxes & charges", icon: Percent, perms: ["charges.manage"] },
      { href: "/console/audit", label: "Audit log", icon: FileClock, perms: ["audit.view"] },
      { href: "/console/settings", label: "Settings & backup", icon: Settings2, perms: ["system.manage"] },
    ],
  },
];

export const KeyIcon = KeyRound;
