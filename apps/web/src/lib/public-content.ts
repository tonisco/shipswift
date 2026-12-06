export interface GuideArticle {
  readonly slug: string
  readonly category: "Getting started" | "Shipping essentials" | "Planning ahead"
  readonly title: string
  readonly description: string
  readonly image: string
  readonly alt: string
  readonly time: string
  readonly intro: string
  readonly sections: readonly { readonly heading: string; readonly body: string }[]
}

export const SHIPPING_GUIDES: readonly GuideArticle[] = [
  {
    slug: "first-shipment",
    category: "Getting started",
    title: "Your first business shipment, step by step.",
    description:
      "A practical starting point, from measuring your cargo to getting ready for collection.",
    image: "/assets/warehouse.jpg",
    alt: "Parcels on a warehouse sorting line",
    time: "5 min read",
    intro:
      "Your first shipment begins before a box leaves the warehouse. A clear picture of your cargo, your route, and your delivery needs makes every handoff clearer.",
    sections: [
      {
        heading: "Start with the goods",
        body: "Write a specific description of what you are sending. Count the packages and note how they are packed: cartons, crates, pallets, or another format. Take measurements after the goods are packed.",
      },
      {
        heading: "Measure the whole shipment",
        body: "Record the outside length, width, and height of each package, together with its gross weight. Include the packaging in your measurements so your operations team can assess cargo accurately.",
      },
      {
        heading: "Confirm both ends of the route",
        body: "Prepare pickup and delivery locations, contact names, and site access details. A warehouse with a loading bay has different handling requirements from a retail storefront.",
      },
      {
        heading: "Decide what timing matters",
        body: "Separate a preferred delivery window from a firm deadline. Knowing where timing is flexible helps balance ocean, air, and road options.",
      },
      {
        heading: "Prepare for collection",
        body: "Check labels, packaging, and commercial documents before pickup day. Keep copies together in your workspace so updates stay matched to your reference.",
      },
    ],
  },
  {
    slug: "choose-freight",
    category: "Shipping essentials",
    title: "Ocean, air, or road? Find your fit.",
    description: "Understand the trade-offs between your timeline, cargo size, route, and budget.",
    image: "/assets/road-freight.jpg",
    alt: "Freight truck on a mountain road",
    time: "4 min read",
    intro:
      "The right transport mode depends on the shipment in front of you. Begin with four questions: where is it going, how large is it, when must it arrive, and what can you spend?",
    sections: [
      {
        heading: "Ocean: make room for larger plans",
        body: "Ocean freight suits larger international replenishment when you can plan ahead. Full-container (FCL) and part-container (LCL) shipments fit different volume profiles.",
      },
      {
        heading: "Air: put timing first",
        body: "Air freight suits time-sensitive inventory or urgent customer orders where arrival date carries high value. Chargeable weight and dimensions shape the available schedule.",
      },
      {
        heading: "Road: connect the miles in between",
        body: "Road freight links suppliers, warehouses, ports, and final recipients. Confirm loading equipment and vehicle access ahead of pickup.",
      },
      {
        heading: "Compare the complete journey",
        body: "Look beyond one leg of the route to include collection, origin intake, main transit, and final delivery.",
      },
    ],
  },
  {
    slug: "shipping-documents",
    category: "Planning ahead",
    title: "The documents that travel with your goods.",
    description: "Bring your shipment information together before your cargo gets moving.",
    image: "/assets/fulfillment.jpg",
    alt: "Organized pallet storage in a warehouse aisle",
    time: "4 min read",
    intro:
      "Consistent shipment details keep senders, operations teams, and receivers aligned. Prepare commercial descriptions and packing counts before origin intake.",
    sections: [
      {
        heading: "Commercial information",
        body: "Keep seller, buyer, goods description, package counts, and declared values consistent across every document.",
      },
      {
        heading: "A clear packing list",
        body: "Record package counts, dimensions, and gross weights cleanly so origin inspection matches physical cartons against your submission.",
      },
      {
        heading: "Transport references",
        body: "Bills of lading, air waybills, and road consignment notes anchor milestone tracking through final delivery.",
      },
      {
        heading: "A final consistency check",
        body: "Confirm names, addresses, and references before collection so your cargo moves without avoidable holds.",
      },
    ],
  },
]

export function getGuideBySlug(slug: string): GuideArticle | undefined {
  const normalized = slug.replace(/^guide-/, "")
  return SHIPPING_GUIDES.find((item) => item.slug === normalized)
}

export interface ServiceLandingConfig {
  readonly slug: string
  readonly name: string
  readonly heading: string
  readonly description: string
  readonly image: string
  readonly alt: string
  readonly features: readonly string[]
  readonly subhead: string
  readonly body: string
  readonly checklist: readonly string[]
}

export const SERVICE_LANDINGS: Record<string, ServiceLandingConfig> = {
  "ocean-freight": {
    slug: "ocean-freight",
    name: "Ocean freight",
    heading: "More room. More possibility.",
    description:
      "Move the goods behind your next chapter with an ocean shipping plan tailored to your container volume and schedule.",
    image: "/assets/generated/ocean.png",
    alt: "Container vessel crossing open water at sunrise",
    features: [
      "Full-container loads",
      "Less-than-container loads",
      "Origin & destination handling",
    ],
    subhead: "A container for the bigger picture.",
    body: "Start with your cargo volume and working dates. Full-container shipping gives larger replenishment its own space, while LCL connects smaller freight volumes cleanly.",
    checklist: [
      "Describe the goods and how cartons or pallets are packed.",
      "Capture total package dimensions and gross weight.",
      "Include inland pickup and final delivery locations.",
    ],
  },
  "air-freight": {
    slug: "air-freight",
    name: "Air freight",
    heading: "For the things that can’t wait.",
    description:
      "Build a priority route around your delivery deadline with clear cargo measurements and milestone visibility.",
    image: "/assets/generated/air.png",
    alt: "Cargo aircraft and loading equipment on an airport apron",
    features: [
      "Time-sensitive cargo",
      "Priority & economy options",
      "Airport & final-mile coordination",
    ],
    subhead: "Give your next deadline a plan.",
    body: "When arrival timing matters, confirm the target delivery window alongside packed dimensions so ShipSwift operations can match capacity to your schedule.",
    checklist: [
      "Confirm the required arrival window before collection.",
      "Weigh and measure packed cartons after sealing.",
      "Note any special handling or lithium/fragile disclosures.",
    ],
  },
  "road-freight": {
    slug: "road-freight",
    name: "Road freight",
    heading: "Every mile. Connected.",
    description:
      "Connect suppliers, ports, warehouses, and retail locations with coordinated pickup windows and delivery evidence.",
    image: "/assets/generated/road.png",
    alt: "Navy freight truck driving along a coastal expressway",
    features: ["Full & part truckloads", "Regional distribution", "Pickup & delivery scheduling"],
    subhead: "From one loading bay to the next.",
    body: "Road freight bridges first-mile collection and final delivery. Clear site access and receiver contact details prevent missed collections.",
    checklist: [
      "Confirm dock height or tail-lift access at both stops.",
      "Prepare carton counts, pallet footprint, and gross weights.",
      "Share gate hours and recipient contact instructions.",
    ],
  },
}

export interface LegalPageConfig {
  readonly slug: "privacy" | "terms" | "cookies"
  readonly title: string
  readonly intro: string
  readonly updatedLabel: string
  readonly sections: readonly { readonly heading: string; readonly body: string }[]
}

export const LEGAL_PAGES: Record<string, LegalPageConfig> = {
  privacy: {
    slug: "privacy",
    title: "Privacy policy",
    intro:
      "How ShipSwift collects, secures, retains, and removes personal and company information.",
    updatedLabel: "Effective 8 December 2026",
    sections: [
      {
        heading: "Account & company information",
        body: "ShipSwift stores your name, verified email address, password credentials or OAuth linkage, two-factor assurance metadata, and company workspace memberships in PostgreSQL to authenticate sessions and enforce tenant isolation.",
      },
      {
        heading: "Operational vs personal ownership",
        body: "Company profiles, shipment histories, audit logs, and financial records remain under company ownership for compliance and reconciliation. Personal identifiers belong to your user account.",
      },
      {
        heading: "Public inquiries & transactional email",
        body: "Inquiries submitted through the contact page are persisted in our operations queue and delivered to staff with tracking via our configured email adapter. One-time verification and password-reset URLs are redacted from structured application logs.",
      },
      {
        heading: "Account deletion requests",
        body: "You can leave a company, transfer sole administrator ownership, or delete your personal account directly inside Workspace Security Settings or request removal through the web entry point on the Contact page.",
      },
    ],
  },
  terms: {
    slug: "terms",
    title: "Terms of use",
    intro:
      "Terms governing access to the ShipSwift website, customer portal, operations tools, and mobile app.",
    updatedLabel: "Effective 8 December 2026",
    sections: [
      {
        heading: "Authorized accounts",
        body: "Company administrators manage team memberships and invitations within their organization. Staff members must maintain active two-factor authentication on every session.",
      },
      {
        heading: "Inquiries, quotes, and bookings",
        body: "Submitting a public contact inquiry opens a conversation with ShipSwift operations. Quoted pricing, carrier confirmation, and booking workflows govern confirmed freight movements.",
      },
      {
        heading: "Acceptable use",
        body: "Users must maintain accurate contact details, respect tenant boundaries, and safeguard credentials and single-use recovery codes.",
      },
    ],
  },
  cookies: {
    slug: "cookies",
    title: "Cookies & storage",
    intro: "Essential session cookies and mobile secure storage used by ShipSwift.",
    updatedLabel: "Effective 8 December 2026",
    sections: [
      {
        heading: "Authentication cookies",
        body: "Web browsers receive HTTP-only Better Auth session and CSRF/two-factor challenge cookies required to sign in and keep workspaces protected.",
      },
      {
        heading: "Mobile secure storage",
        body: "The ShipSwift Expo app persists encrypted session credentials exclusively in platform-backed Expo SecureStore and sends session cookies only to the configured ShipSwift API host.",
      },
      {
        heading: "No advertising trackers",
        body: "ShipSwift does not load third-party advertising pixels or cross-site ad trackers.",
      },
    ],
  },
}
