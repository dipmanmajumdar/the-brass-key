/** Catalogue of permissions used to guard staff features (FR 1.22). */
export const PERMISSIONS = {
  "dashboard.view": "View the operations dashboard",
  "guests.read": "View guest records",
  "guests.write": "Create and update guest records",
  "rooms.manage": "Create and edit room types, rooms and rates",
  "rooms.block": "Block and release rooms",
  "rooms.status": "Update room operational status",
  "reservations.read": "View all reservations",
  "reservations.manage": "Create, modify and cancel reservations for guests",
  "frontdesk.operate": "Check guests in/out and assign rooms",
  "billing.manage": "Generate invoices and post charges",
  "payments.process": "Record payments",
  "refunds.request": "Request refunds",
  "refunds.approve": "Approve or reject refunds",
  "housekeeping.manage": "Create, assign and inspect housekeeping tasks",
  "housekeeping.work": "Work on assigned housekeeping tasks",
  "services.manage": "Handle guest service requests",
  "restaurant.manage": "Manage menu and restaurant orders",
  "inventory.manage": "Manage stock and suppliers",
  "maintenance.report": "Report maintenance issues",
  "maintenance.manage": "Assign, resolve and close maintenance work orders",
  "staff.manage": "Manage staff profiles and shifts",
  "roles.manage": "Manage roles and permissions",
  "offers.manage": "Manage promotions and packages",
  "notifications.send": "Send notifications to users",
  "reviews.moderate": "Moderate guest reviews",
  "tickets.manage": "Handle complaints and support tickets",
  "reports.view": "Generate reports and analytics",
  "audit.view": "View the audit log",
  "charges.manage": "Configure taxes and charges",
  "system.manage": "Manage system configuration and backups",
} as const;

export type Permission = keyof typeof PERMISSIONS;
export const ALL_PERMISSIONS = Object.keys(PERMISSIONS) as Permission[];

/** Permissions the Administrator role can never lose (prevents lock-out). */
export const MANDATORY_ADMIN_PERMISSIONS: Permission[] = ["roles.manage", "system.manage", "staff.manage"];

export const DEFAULT_ROLES: { key: string; name: string; description: string; permissions: Permission[] }[] = [
  { key: "GUEST", name: "Guest", description: "Hotel guest with a self-service account", permissions: [] },
  {
    key: "RECEPTIONIST",
    name: "Receptionist",
    description: "Front office: reservations, check-in/out, billing",
    permissions: [
      "dashboard.view", "guests.read", "guests.write", "rooms.status", "rooms.block", "reservations.read",
      "reservations.manage", "frontdesk.operate", "billing.manage", "payments.process", "refunds.request",
      "services.manage", "maintenance.report", "tickets.manage", "housekeeping.manage",
    ],
  },
  {
    key: "HOUSEKEEPING",
    name: "Housekeeping Staff",
    description: "Room cleaning, linen and inspections",
    permissions: ["dashboard.view", "housekeeping.work", "rooms.status", "maintenance.report", "services.manage", "inventory.manage"],
  },
  {
    key: "RESTAURANT",
    name: "Restaurant Staff",
    description: "Dining, room service and menu",
    permissions: ["dashboard.view", "restaurant.manage", "services.manage", "inventory.manage"],
  },
  {
    key: "MAINTENANCE",
    name: "Maintenance Staff",
    description: "Repairs and engineering work orders",
    permissions: ["dashboard.view", "maintenance.report", "maintenance.manage", "rooms.status", "inventory.manage"],
  },
  {
    key: "MANAGER",
    name: "Manager",
    description: "Hotel operations manager",
    permissions: [
      "dashboard.view", "guests.read", "guests.write", "rooms.manage", "rooms.block", "rooms.status",
      "reservations.read", "reservations.manage", "frontdesk.operate", "billing.manage", "payments.process",
      "refunds.request", "refunds.approve", "housekeeping.manage", "services.manage", "restaurant.manage",
      "inventory.manage", "maintenance.report", "maintenance.manage", "staff.manage", "offers.manage",
      "notifications.send", "reviews.moderate", "tickets.manage", "reports.view", "audit.view", "charges.manage",
    ],
  },
  { key: "ADMIN", name: "Administrator", description: "Full system access", permissions: [...ALL_PERMISSIONS] },
];
