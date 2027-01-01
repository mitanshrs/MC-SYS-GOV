export type ApprovalStatus =
  | 'Pending_Gov_Worker'
  | 'Pending_Official_Gov'
  | 'Approved'
  | 'Declined';

export type NetworkTier =
  | 'Inter-District'
  | 'Inter-City'
  | 'Inter-State'
  | 'International';

export type RailLineStatus = 'Active' | 'Digging' | 'Maintenance' | 'Planned';

export type CurrencyChoice = 'MAT' | 'EMR' | 'POSTPAID';

export type StaffRank =
  | 'Highway Checker'
  | 'Station Checker'
  | 'City Entry Checker'
  | 'Bank Branch Teller'
  | 'Bank Deposit Checker'
  | 'Bank Branch Manager'
  | 'Checkpoint Worker'
  | 'Doc Office Worker'
  | 'Gov Worker'
  | 'Official Gov';

export type ToolPermission =
  | 'overview'
  | 'doc_search'
  | 'vip_lane'
  | 'routes'
  | 'citizens'
  | 'plots'
  | 'transit'
  | 'passes'
  | 'approvals'
  | 'staff_roles'
  | 'shops'
  | 'bank'
  | 'taxes'
  | 'settings';

export interface CivicRole {
  id: string;
  code: string; // e.g. 'CP-MC0103', 'GOV-ADMIN', 'AGENT-SELLER'
  name: string;
  description?: string;
  allowedTools: ToolPermission[];
  allowedCheckpointCodes: string[]; // empty = unrestricted (or worker's assignedCheckpointCode)
  allowedLaneCodes: string[]; // empty = worker picks any lane on shift start
  canApproveGovWorker: boolean;
  canApproveOfficialGov: boolean;
  canDeleteOrTransfer: boolean;
  instantApproval: boolean;
}

export interface TierConfig {
  tier: NetworkTier;
  basePriceIon: number;
  governingLevel: string;
  description: string;
}

export interface DiscountConfig {
  durationDiscounts: Record<string, number>;
  cadenceBonuses: Record<string, number>;
  volumeBonusPerTicket: number;
  maxDiscountPct: number;
}

export type TierRarity = 'basic' | 'hard_to_get' | 'unique_limited';

export interface RewardTierDef {
  id: string;
  name: string;
  rank: number; // Higher rank = stronger offers & perks
  rarity?: TierRarity;
  colorHint?: 'slate' | 'sky' | 'amber' | 'emerald' | 'violet' | 'rose';
  description?: string;
  perkSummary?: string; // e.g. "Everyday merchant cashback"
}

export interface CardTierDef {
  id: string;
  name: string;
  rank: number; // Higher rank = higher tier (for "on or above that tier" rewards)
  rarity?: TierRarity; // basic | hard_to_get | unique_limited
  colorHint?: 'slate' | 'sky' | 'amber' | 'emerald' | 'violet' | 'rose';
  description?: string;
  unlockRequirement?: string; // e.g. "Min 5,000 EMR balance & branch approval"
  maxSupply?: number; // Optional cap for Unique / Limited cards
  defaultRewardTierId?: string; // Linked Reward Tier unlocked by this card tier
  pointsPerEmr?: number; // Default points earned per 1 EMR spent on cards of this tier (default 1)
  networks: ('Visa' | 'Mastercard')[];
}

export type RewardRecurrenceCadence =
  | 'daily'
  | 'weekly'
  | 'biweekly'
  | 'monthly'
  | 'quarterly'
  | 'yearly';

export interface CardRewardRule {
  id: string;
  title: string;
  enabled: boolean;
  networks: ('Visa' | 'Mastercard')[];
  isFixed?: boolean; // true = Fixed (permanent), false = Limited-Time
  isRecurring?: boolean; // true = Recurring fixed reward (e.g. 50% off at X every week/month)
  recurrenceCadence?: RewardRecurrenceCadence;
  recurrenceLabel?: string; // Optional custom schedule label (e.g. "Wednesday", "1st of Month")
  recurrenceLimitPerPeriod?: number; // Max redemptions per card per period (default 1; 0 = unlimited)
  startsAt?: string; // Optional ISO start date for limited-time offers
  endsAt?: string; // Optional ISO end/expiry date for limited-time offers
  rewardMode?: 'cashback' | 'claimable_bonus'; // 'cashback' = auto on spend, 'claimable_bonus' = one-time or recurring card perk/EMR claim
  perkLabel?: string; // Optional perk label for claimable bonuses
  merchantDocIds?: string[]; // Multiple specific stores (OR matched with merchantCategories & chainGroups)
  merchantCategories?: string[]; // e.g. ['Food & Tavern', 'Retail'] (OR matched with merchantDocIds)
  chainGroups?: string[]; // Store chains / groups (e.g. ['Starbara', 'Civic Bank']) across multiple locations
  minSpendEmr?: number;
  firstPaymentOnly?: boolean; // Triggers only once (e.g. first 100+ EMR payment for 5% cashback)
  firstPaymentScope?: 'first_ever_tx' | 'first_qualifying_tx'; // Default 'first_qualifying_tx'
  minTierRank?: number;
  rewardTierId?: string; // Categorizes this offer into a Reward Tier
  minRewardTierRank?: number; // Optional Reward Tier rank gate
  cashbackPct?: number;
  fixedBonusEmr?: number;
  maxCashbackEmr?: number;
  payoutDelayDays?: number; // defaults to 7 days
  disableGamble?: boolean; // Optional: block Mastercard gamble wheel on transactions receiving this offer
  rewardNote?: string;
}

export interface CardTierFixedReward {
  id: string;
  title: string;
  minTierRank: number;
  rewardTierId?: string;
  minRewardTierRank?: number;
  networks: ('Visa' | 'Mastercard')[];
  bonusEmr?: number;
  perkLabel?: string;
  enabled: boolean;
  isFixed?: boolean;
  isRecurring?: boolean;
  recurrenceCadence?: RewardRecurrenceCadence;
  recurrenceLabel?: string;
  recurrenceLimitPerPeriod?: number;
  startsAt?: string;
  endsAt?: string;
}

export type RewardRedemptionKind = 'mat_ion' | 'emr_credit' | 'credit_bill' | 'perk_voucher';

export interface RewardRedemptionItem {
  id: string;
  title: string;
  description?: string;
  kind: RewardRedemptionKind;
  pointsCost: number;
  valueIon?: number; // Used when kind === 'mat_ion'
  valueEmr?: number; // Used when kind === 'emr_credit' | 'credit_bill'
  perkLabel?: string; // Used when kind === 'perk_voucher'
  chainGroup?: string; // Optional store chain/group where voucher applies
  enabled: boolean;
}

export interface RegistryMeta {
  id: string;
  name: string;
  openAccess: boolean;
  emrPerIon: number;
  seeded: boolean;
  ownerId: string;
  adminPasscodeHash?: string;
  worldSeed?: string;
  worldVersion?: string;
  worldEdition?: 'Bedrock' | 'Java';
  disableSeedViewForEveryone?: boolean;
  nonRenderCutoffChunks?: number;
  nonRenderChunkKeys?: string[];
  renderOriginChunkX?: number;
  renderOriginChunkZ?: number;
  tierConfigs: TierConfig[];
  discountConfig: DiscountConfig;
  cardTiers?: CardTierDef[];
  rewardTiers?: RewardTierDef[];
  cardRewardRules?: CardRewardRule[];
  cardTierRewards?: CardTierFixedReward[];
  rewardCatalog?: RewardRedemptionItem[];
}

export type TerritoryKind = 'nation' | 'state' | 'city' | 'special';

export interface Territory {
  id: string;
  kind: TerritoryKind;
  code: string;
  fullCode: string; // e.g., MC, MC-01, MC-CK
  name: string;
  parentId?: string;
  parentCode?: string;
  notes?: string;
}

export interface CivicRecordEntry {
  docId: string; // CR-xxxx
  date: string;
  type: 'Ban' | 'Clearance' | 'Warning' | 'Note';
  cityCode?: string;
  reason: string;
  madeByMark: string;
  approvedByMark: string;
}

export interface CitizenPasskey {
  id: string; // Base64URL WebAuthn credentialId (rawId)
  label: string; // Friendly device name, e.g. "iPhone · Safari"
  publicKeySpki?: string; // Base64URL SubjectPublicKeyInfo for cryptographic signature verification
  algorithm?: number; // COSE algorithm (-7 ES256, -257 RS256)
  transports?: string[]; // WebAuthn transports (internal, hybrid, usb, ble, nfc)
  createdAt: string; // ISO date string
  lastUsedAt?: string; // ISO date string
}

export interface PermanentAgentGrant {
  officialMark: string; // e.g., MC-01-ATS-01
  agentUsername?: string;
  shopName?: string;
  grantedAt: string;
}

export interface Citizen {
  id: string;
  docId: string; // CZ-xxxx
  username: string;
  setupCode: string;
  setupClaimed: boolean;
  passwordHash?: string; // Salted SHA-256 hash — never displayed or readable
  passwordSet?: boolean;
  bankPinHash?: string; // Salted SHA-256 hash for unlocking Civic Bank App & bank security
  bankPinSet?: boolean;
  pinMode?: 'fixed' | 'otp_30s'; // Default PIN verification mode: Fixed PIN or 30s rotating One-Time PIN
  otpPinDigits?: 4 | 6; // Digit length for rotating One-Time PIN (default 6)
  otpPinSeed?: string; // Random hex seed rotated after every completed transaction
  otpPinLockedHash?: string; // Salted SHA-256 hash of the code locked for 2 mins during an active prompt
  otpPinLockedWindow?: number; // 30s epoch window that produced the locked code
  otpPinLockedUntil?: string; // ISO expiry timestamp (now + 2 min) while a transaction prompt is locked
  otpPinLockedForAction?: string; // Label of the transaction currently locking the OTP code
  deviceAuthEnabled?: boolean; // Enables WebAuthn platform biometrics/passkey on trusted devices
  passkeys?: CitizenPasskey[]; // Registered WebAuthn Passkeys for 1-tap CZ login & device verification (max 10)
  agentAccessCode?: string; // Fixed code given to Agents to create/manage under this CZ (no delete/ownership change)
  authorizedAgentGrants?: PermanentAgentGrant[]; // Agents granted permanent access via App Code + Agent Code (max 40)
  defaultBankAccountId?: string; // Default Civic Bank FinanceRecord.id (opens in Bank & pre-selected on non-Send bank payments)
  defaultPayMethod?: 'own_bank' | 'mat_vault' | 'quick_pay' | 'charge_card' | 'payment_number'; // Default payment method when supported
  defaultQuickPayCardId?: string; // Default Visa/Mastercard FinanceRecord.id for Quick Pay
  defaultSendSourceKey?: string; // Default Send tab source: 'bank:<id>' | 'card:<id>' (RuPay Credit UPI)
  defaultPayNumSourceKey?: string; // Default Pay # tab source: 'bank:<id>' | 'card:<id>' (RuPay Credit UPI)
  defaultBillsBankAccountId?: string; // Default Bills tab Civic Bank FinanceRecord.id
  defaultBillsTaxCurrency?: 'EMR' | 'MAT'; // Default Bills tab tax currency (EMR Bank or MAT Vault)
  chatEncryptionMode?: ChatEncryptionMode; // Preferred messaging encryption: 'none', 'cz' (normal), or 'device' (plus)
  chatCzPublicKeyJwk?: string; // RSA-OAEP-2048 public key for CZ Encryption (private key stored separately in chatKeys)
  chatDevicePublicKeyJwk?: string; // Legacy/latest RSA-OAEP-2048 public key for Device Encryption+ (private key stays ONLY on device)
  chatDeviceKeys?: CitizenDeviceKeyEntry[]; // Multi-device public keys for Device Encryption+ (max 10 devices per citizen)
  chatKeyUpdatedAt?: string; // ISO timestamp of last key publication
  homeAreaCode: string;
  standing: 'Good Standing' | 'Flagged' | 'Restricted';
  bannedCityCodes: string[];
  civicRecords: CivicRecordEntry[];
  madeByMark: string;
  approvedByMark: string;
  approvalStatus: ApprovalStatus;
}

export interface PlotBlock {
  x: number;
  y: number;
  z: number;
  rateIon: number;
}

export type PlotType =
  | 'general'
  | 'house'
  | 'apt_building'
  | 'shop'
  | 'bank'
  | 'agent'
  | 'office'
  | 'commercial'
  | 'port';

export type PlotAddressCategory =
  | 'house'
  | 'shop'
  | 'bank'
  | 'apartment'
  | 'office'
  | 'commercial'
  | 'land';

export type OwnershipKind =
  | 'private_person'
  | 'private_business'
  | 'government'
  | 'apartment_residents';

export interface Plot {
  id: string;
  docId: string; // PL-xxxx
  citizenDocId: string;
  areaCode: string;
  name: string;
  plotType?: PlotType;
  addressCategory?: PlotAddressCategory;
  districtName?: string;
  sectionName?: string;
  roadName?: string;
  streetAddress?: string;
  stackLabel?: string; // e.g. 'Floor 3 · Unit 3B' or 'Roof Penthouse'
  buildingName?: string; // e.g. 'Emerald Heights Apartments'
  addressLine?: string; // e.g. '104 Oakridge Ave, District MC-01'
  pinCode?: string; // Auto chunk-derived Postal PIN Code (e.g. '500500')
  // Housing area / pre-cut plot & house status
  housingPrefix?: string; // e.g. 'P' for Plierno housing area
  plotCode?: string; // e.g. 'P01', 'P06', 'P07'
  isPrivateHouse?: boolean; // true = private house plot, false = apartment/other
  isClaimed?: boolean; // explicit claimed status flag
  // Apartment complex & block ownership specs (flat no. is ownership-record only, never public land)
  apartmentComplexName?: string; // e.g. 'Colo Apartments'
  blockName?: string; // e.g. 'Block A'
  floorCount?: number;
  unitsPerFloor?: number;
  floorGapBlocks?: number; // 0 allowed (e.g. Colo Apartments has 0 block gap)
  flatWidth?: number;
  flatLength?: number;
  flatHeight?: number;
  blockWidth?: number; // auto from plot maxX - minX + 1
  blockLength?: number; // auto from plot maxZ - minZ + 1
  blockHeight?: number; // auto from floorCount * flatHeight + (floorCount - 1) * floorGapBlocks
  publicLandOnly?: boolean; // true: only apartment & block appear on public land
  flatNumber?: string; // ownership-record only — not rendered on public land
  floor1StartY?: number; // optional calibrated starting Y level for Floor 1 (F1)
  claimSource?: 'map' | 'coords'; // must either claim from an existing map entry or by coords + rate (auto-linked)
  linkedMapFeatureId?: string; // linked MapFeature.id
  linkedMapFeatureDocId?: string; // linked MapFeature.docId (e.g. MAP-GEO-XXXX)
  linkedMapFeatureName?: string; // linked MapFeature.name snapshot
  // Ownership classification (shop plots belong to business name & transfer with the business)
  ownershipType?: OwnershipKind;
  ownerBusinessDocId?: string; // e.g. MR-MC01-1234
  ownerBusinessName?: string; // displayed as primary owner for business/shop plots
  ownerGroupLabel?: string; // e.g. 'People of Colo Apartments' or 'Federal Government'
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  minZ: number;
  maxZ: number;
  defaultRateIon: number;
  blocks: PlotBlock[];
  totalIon: number;
  madeByMark: string;
  approvedByMark: string;
  approvalStatus: ApprovalStatus;
}

export type MapFeatureKind =
  | 'highway'
  | 'road'
  | 'district'
  | 'section'
  | 'store'
  | 'bank'
  | 'agent_shop'
  | 'gov_office'
  | 'housing_area'
  | 'apartment'
  | 'office_building'
  | 'address'
  | 'no_info'
  | 'non_render'
  | 'under_render'
  | 'ready_to_claim_plot'
  | 'ready_house_plot'
  | 'ready_apt_building_plot'
  | 'ready_commercial_plot'
  | 'ready_office_plot'
  | 'claimable_port'
  | 'taken_plot'
  | 'gov_land'
  | 'private_land'
  | 'border'
  | 'checkpoint'
  | 'city_boundary'
  | 'landmark'
  | 'building';

export type GroundFloorMode = 'lobby' | 'flat' | 'commercial' | 'parking' | 'amenities';

export type PriceCalcMode = 'per_block' | 'total';

export interface ApartmentBlockDef {
  id: string;
  blockCode: string; // e.g. 'A', 'B', 'C'
  blockName?: string; // optional display label e.g. 'Tower A'
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  minZ: number;
  maxZ: number;
  floorCount: number; // number of upper floors (starting at Floor 1)
  floor1StartY?: number; // optional calibrated starting Y level for Floor 1 (F1)
  gfMode: GroundFloorMode; // is Ground Floor a flat or lobby / commercial / parking / amenities
  unitsPerFloor: number; // if 1 => (block)(floor) e.g. A01; if >1 => (block)(floor)(no) e.g. A102
  floorGapBlocks: number; // gap between each ownership line (0 allowed)
  flatWidth: number; // unique flat/room width for this block
  flatLength: number; // unique flat/room length for this block
  flatHeight: number; // unique flat/room height for this block
  priceMode?: PriceCalcMode; // edit price per block or total price per room (opposite auto-calculates)
  flatPricePerBlockIon?: number;
  flatTotalPriceIon?: number;
}

export interface MapPoint3D {
  x: number;
  y: number;
  z: number;
}

export interface StoreMenuItem {
  id: string;
  name: string;
  description?: string;
  category?: string;
  subGroup?: string;
  sizeOption?: string;
  priceEmr?: number;
  priceIon?: number;
  priceLinked?: boolean;
  available: boolean;
}

export interface MapFeature {
  id: string;
  docId: string; // MAP-XXXX
  kind: MapFeatureKind;
  name: string;
  areaCode?: string;
  districtName?: string;
  sectionName?: string;
  roadName?: string;
  streetAddress?: string;
  storeCategory?: string;
  chainGroup?: string; // Store/location chain or group (e.g. 'Civic Bank', 'Starbara')
  menuItems?: StoreMenuItem[]; // Menu / items available list for stores & locations
  managerCitizenDocIds?: string[]; // Citizen Doc IDs permitted to manage this listing (no location edits)
  buildingOrComplex?: string;
  floorOrUnit?: string;
  pinCode?: string; // Auto chunk-derived Postal PIN Code (e.g. '500500')
  merchantDocId?: string;
  staffDocId?: string;
  branchCode?: string; // Linked Bank Branch docId/branchCode (e.g., BR-xxxx or BR-MC01-MAIN)
  status?: string;
  ownerCitizenDocId?: string;
  claimPriceIon?: number; // Total claim/lease price (ION)
  priceMode?: PriceCalcMode; // 'per_block' or 'total'
  pricePerBlockIon?: number; // Rate per 3D block (ION)
  // Housing area / pre-cut plot fields
  housingPrefix?: string; // e.g. 'P' for Plierno housing area
  plotCode?: string; // e.g. 'P01', 'P06', 'P07'
  isPrivateHouse?: boolean; // private house vs apartment/other
  isClaimed?: boolean; // explicit claimed status flag
  // Apartment complex & block specs mirrored on pre-cut plot / apartment feature
  apartmentComplexName?: string; // e.g. 'Colo Apartments'
  blockName?: string; // e.g. 'Block A'
  floorCount?: number;
  unitsPerFloor?: number;
  floorGapBlocks?: number; // 0 allowed
  flatWidth?: number;
  flatLength?: number;
  flatHeight?: number;
  blockWidth?: number;
  blockLength?: number;
  blockHeight?: number;
  floor1StartY?: number; // optional calibrated starting Y level for Floor 1 (F1)
  // Multi-block or single-block apartment complex definition (only Apartment shows on map; blocks & flats show inside Info)
  isSingleBlock?: boolean; // true = single building (no block prefix: 01, 102); false/unset = multi-block (A01, A102)
  apartmentBlocks?: ApartmentBlockDef[];
  // Ownership classification (shop plots belong to business name & transfer with the business)
  ownershipType?: OwnershipKind;
  ownerBusinessDocId?: string;
  ownerBusinessName?: string;
  ownerGroupLabel?: string;
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  minZ: number;
  maxZ: number;
  points?: MapPoint3D[];
  notes?: string;
  colorHint?: string;
  madeByMark?: string;
  approvedByMark?: string;
}

export interface GalleryTerrainItem {
  id: string;
  title: string;
  imageUrl: string;
  publicId?: string;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  yLevel?: number;
  coordMode?: 'corners' | 'center_scale';
  mapScale?: string;
  blocksPerPixel?: number;
  widthPx?: number;
  heightPx?: number;
  visible?: boolean;
  opacity?: number;
  uploadedByMark?: string;
  notes?: string;
  ownerId: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface Station {
  id: string;
  code: string;
  name: string;
  areaCode: string;
  tiersServed: NetworkTier[];
  transferStationIds: string[];
  accessMode: 'separate_lines' | 'shared_line_multi_tier';
}

export interface EntryTierPrice {
  tierLabel: string;
  priceIon: number;
}

export interface RailLine {
  id: string;
  code: string;
  name: string;
  tier: NetworkTier;
  status: RailLineStatus;
  stationIds: string[];
  governingBody: string;
  entryTierPrices: EntryTierPrice[];
}

export interface HighwayLane {
  code: string; // e.g. 'STD', 'FAST', 'VIP', 'HOME'
  name: string; // e.g. 'Standard Lane', 'Fast Express Lane', 'VIP Checking Lane', 'Citizen Last-Stop Arrival Lane'
  surchargeIon: number; // extra ION per checkpoint (0 for standard / citizen arrival)
  citizenHomeFree?: boolean; // dedicated lane for citizens entering their home city at last stop
}

export type CheckpointGateStatus = 'Active' | 'OffOpen' | 'FreeOpen';

export interface HighwayCheckpoint {
  code: string; // e.g., MC-03-01, MC-01-03, MC-03-02, MC-02-RC
  fromAreaCode: string;
  toAreaCode: string;
  segmentPriceIon: number;
  vipLaneEnabled: boolean;
  gateStatus?: CheckpointGateStatus; // 'Active' (default manned), 'OffOpen' (gate off/open; highway ticket assumed), 'FreeOpen' (0 ION free connector)
  bypassFromOrigins?: string[]; // Origin area codes that bypass this checkpoint on trunk traffic (e.g. ['MC-03'] bypasses MC-02-01)
  chargeWhenBypassed?: boolean; // When true (default), bypassed checkpoint toll still applies for highway usage
  assumedTicketFrom?: string; // Upstream active gate code covering travelers on this open highway segment (e.g. 'MC-03-01')
}

export interface Highway {
  id: string;
  code: string; // e.g., MC-302-HW
  name: string;
  tier: NetworkTier;
  governingBody: string;
  orderedStops: string[]; // e.g., ['MC-03', 'MC-01', 'MC-02', 'MC-CK']
  checkpoints: HighwayCheckpoint[];
  lanes?: HighwayLane[];
}

export interface PostpaidTrip {
  id: string;
  timestamp: string;
  mode: 'train' | 'highway';
  checkpointCode: string;
  laneCode?: string;
  laneName?: string;
  fromArea: string;
  toArea: string;
  feeIon: number;
  workerUsername: string;
  workerMark: string;
  settled: boolean;
  claimKind?: 'Direct' | 'Bypass' | 'OpenGate' | 'Station' | 'CityEntry';
}

export interface TransitPass {
  id: string;
  kind: 'prepaid' | 'postpaid' | 'membership';
  docId: string; // TR-, HW-, IC-, PP-, MB-
  citizenDocId: string;
  citizenUsername: string;
  mode: 'train' | 'highway' | 'all';
  includesIntercity: boolean;
  tier?: string;
  laneCode?: string;
  laneName?: string;
  laneSurchargeIon?: number;
  originAreaCode?: string;
  destinationAreaCode?: string;
  routeStops?: string[]; // Ordered stops e.g. ['MC-02', 'MC-01', 'MC-03']
  coveredCheckpointCodes?: string[];
  homeCityExemptCheckpoints?: string[];
  coveredLineIds?: string[];
  priceIon: number;
  paidCurrency: CurrencyChoice;
  status: 'Pending' | 'Active' | 'Used' | 'Expired' | 'Revoked' | 'Declined' | 'Suspended';
  readyForUse?: boolean; // true or undefined = In Use; false = Not To Be Used (Emergency Hold)
  declineReason?: string;
  // Postpaid fields
  creditLimitIon?: number;
  trips?: PostpaidTrip[];
  // Membership fields
  ticketsPerCycle?: number;
  cadence?: 'Daily' | 'Weekly' | 'Bi-Weekly' | 'Monthly';
  scheduleDay?: string;
  durationMonths?: number;
  totalTickets?: number;
  ticketsUsed?: number;
  durationDiscountPct?: number;
  scheduleDiscountPct?: number;
  // Provenance
  madeByMark: string;
  approvedByMark: string;
  approvalStatus: ApprovalStatus;
}

export interface ShopSeller {
  sellerNumber: string; // e.g., '01', '02'
  officialMark: string; // e.g., MC-01-ATS-02
  username: string;
  linkedCitizenDocId?: string;
  roleId?: string;
  accessPin?: string;
  pinHash?: string;
  active: boolean;
}

export type AgentPaymentMethod = 'Cash' | 'Online';
export type AgentSettlementMode = 'NetOffset' | 'CashRemit' | 'CommissionCollect' | 'DualOnline';
export type AgentSettlementChannel = 'BankCash' | 'OnlineBank' | 'Offset';

export interface AgentSettlementLog {
  id: string;
  txId: string;
  timestamp: string;
  mode: AgentSettlementMode;
  cashChannel: AgentSettlementChannel;
  commissionChannel: AgentSettlementChannel;
  cashSettledIon: number;
  commissionSettledIon: number;
  netDirection: 'AgentToGov' | 'GovToAgent' | 'Even';
  netAmountIon: number;
  bankAccountId?: string;
  bankDocId?: string;
  actorMark: string;
  note: string;
}

export interface StaffRecord {
  id: string;
  kind: 'building' | 'worker' | 'shop';
  docId: string; // GO-xxxx, WK-xxxx, SH-xxxx
  areaCode: string; // e.g., MC-01
  code: string; // buildingCode e.g. D3, or shopCode e.g. ATS
  name: string;
  officialMark: string; // MC-01-GOV-D3 or MC-01-GOV-D3 (028) or MC-01-ATS
  // Worker fields
  workerNumber?: number;
  username?: string;
  rank?: StaffRank;
  buildingId?: string;
  linkedCitizenDocId?: string; // Gov worker's CZ linked to their job
  roleId?: string; // Assigned CivicRole ID controlling tool & checkpoint access
  assignedCheckpointCode?: string;
  accessPin?: string;
  pinHash?: string;
  passkeys?: CitizenPasskey[]; // Registered WebAuthn Passkeys for Gov Worker sign-in (max 10)
  // Building fields
  instantApproval?: boolean;
  handlesIntercity?: boolean;
  // Shop fields
  ownerCitizenDocId?: string;
  commissionRate?: number; // 0.05
  commissionEarnedIon?: number;
  commissionPaidIon?: number;
  cashCollectedIon?: number;
  cashRemittedIon?: number;
  onlineSalesIon?: number;
  settlementHistory?: AgentSettlementLog[];
  sellers?: ShopSeller[];
  active: boolean;
}

export type FlexiblePaymentMethod =
  | 'Cash'
  | 'Online'
  | 'BankAccount'
  | 'DebitCard'
  | 'CreditCard'
  | 'OtherPayerBank'
  | 'OtherPayerCard'
  | 'MATVault';

export interface ApprovalRequest {
  id: string;
  docType: string;
  targetCollection: string;
  targetDocKey: string;
  targetDocId: string;
  summary: string;
  citizenDocId: string;
  amountIon: number;
  madeByMark: string;
  isAgentSubmission: boolean;
  shopId?: string;
  paymentMethod?: AgentPaymentMethod;
  payerBankAccountId?: string;
  paidViaOnline?: boolean;
  // Flexible CZ payment & third-party payer audit
  paymentChoice?: FlexiblePaymentMethod;
  payerCitizenDocId?: string;
  payerLabel?: string;
  payerCardId?: string;
  payerCardLast4?: string;
  paidOnSubmit?: boolean;
  paymentTxId?: string;
  // Priority Approval Queue fields
  isPriority?: boolean;
  priorityFeeIon?: number;
  priorityTier?: 'Standard' | 'Express' | 'Urgent' | 'Custom';
  priorityPaidByCitizenDocId?: string;
  priorityPaymentMethod?: FlexiblePaymentMethod;
  priorityTxId?: string;
  requiredRank: 'Gov Worker' | 'Official Gov';
  status: 'Pending' | 'Approved' | 'Declined';
  approvedByMark?: string;
  reviewNote?: string;
}

export type BankAccountType = 'Savings' | 'Current' | 'Business';
export type CardType = 'Debit' | 'Credit';
export type CardNetwork = 'RuPay' | 'Visa' | 'Mastercard';

export interface BankTransaction {
  id: string;
  txId?: string; // DP-..., WD-..., UP-..., CC-... unique receipt/reference ID
  timestamp: string;
  type:
    | 'Deposit'
    | 'Withdrawal'
    | 'Transfer'
    | 'UPIPayment'
    | 'CreditCardUPI'
    | 'CreditCardSpend'
    | 'CreditCardBill'
    | 'MerchantSale'
    | 'QuickPay'
    | 'PaymentRequest'
    | 'BranchTransfer'
    | 'Exchange'
    | 'TaxPayment'
    | 'PostpaidSettlement'
    | 'PassPurchase'
    | 'PriorityFee'
    | 'CommissionPayout'
    | 'InterestPayout'
    | 'CreditInterest'
    | 'Refund'
    | 'DepositReversal'
    | 'CardPaymentTax'
    | 'CashbackPayout'
    | 'TierReward'
    | 'GambleRefund'
    | 'PointsRedeem'
    | 'PointsEarned';
  amountEmr?: number;
  amountIon?: number;
  counterparty?: string;
  branchCode?: string;
  branchName?: string;
  tellerMark?: string;
  upiId?: string;
  cardId?: string;
  cardLast4?: string;
  cardNetwork?: CardNetwork;
  merchantId?: string;
  merchantDocId?: string;
  merchantName?: string;
  paymentMethod?: 'QuickPay' | 'CardPOS' | 'CreditSpend' | 'UPI' | 'PaymentNumber';
  cardTaxEmr?: number;
  cardTaxPaidBy?: 'Free' | 'Customer' | 'Merchant';
  refunded?: boolean;
  refundOfTxId?: string;
  pointsEarned?: number;
  disputeStatus?: 'None' | 'Pending' | 'Refunded' | 'Declined';
  gambledStatus?: 'None' | 'Won' | 'Lost';
  gambleOddsPct?: number;
  gambleId?: string;
  cashbackPendingEmr?: number;
  billDocId?: string;
  billItems?: BillLineItem[];
  note: string;
}

export type BillPaymentMode =
  | 'Cash'
  | 'Bank'
  | 'DebitCard'
  | 'CreditCard'
  | 'UPI'
  | 'QuickPay'
  | 'PaymentNumber'
  | 'MATVault'
  | 'Escrow'
  | 'Other';

export interface BillLineItem {
  id: string;
  name: string;
  category?: string;
  subGroup?: string;
  sizeOption?: string;
  qty: number;
  unitPriceEmr: number;
  unitPriceIon?: number;
  totalEmr: number;
  totalIon?: number;
}

export interface TransactionBill {
  id: string;
  docId: string; // BL-xxxx
  txId?: string;
  paymentMode: BillPaymentMode;
  isCashRegistered: boolean;
  buyerCitizenDocId: string;
  buyerUsername: string;
  sellerMerchantDocId?: string;
  sellerName?: string;
  sellerCitizenDocId?: string;
  branchCode?: string;
  items: BillLineItem[];
  subtotalEmr: number;
  taxEmr: number;
  cardTaxEmr?: number;
  totalEmr: number;
  totalIon?: number;
  status: 'Paid' | 'Pending' | 'Refunded';
  note?: string;
  madeByMark: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface FinanceRecord {
  id: string;
  kind:
    | 'bank'
    | 'branch'
    | 'tax'
    | 'scan'
    | 'card'
    | 'bank_request'
    | 'bank_alert'
    | 'merchant'
    | 'quick_pay'
    | 'payment_request'
    | 'deposit_check'
    | 'card_cashback'
    | 'card_gamble';
  docId: string; // BK-xxxx, BR-xxxx, TX-xxxx, SC-xxxx, CD-xxxx, BTR-xxxx, OTP-xxxx, FRD-xxxx, ALR-xxxx, MR-xxxx, QP-xxxx, PN-xxxx, DCK-xxxx, CBK-xxxx, GMB-xxxx
  citizenDocId?: string;
  // Branch & Multi-Account Banking fields
  branchCode?: string; // e.g. BR-MC01-MAIN
  branchName?: string; // e.g. Marcus Central Main Branch
  areaCode?: string; // e.g. MC-01
  accountType?: BankAccountType; // Savings | Current | Business
  accountLabel?: string; // e.g. Primary Savings, Apex Shop Operating
  upiIds?: string[]; // e.g. ['alex@civicpay', 'alex@mcbank']
  upiPinHash?: string; // Salted SHA-256 hash — required to authorize UPI payments
  upiPinSet?: boolean;
  isDefaultUsernameReceive?: boolean; // Routes MC username UPI payments to this account
  emeraldBalance?: number;
  matVaultIon?: number;
  rewardPoints?: number; // 1 EMR spent = 1 point; 100 points = 0.1 ION (1 IUG)
  totalRewardPointsEarned?: number;
  totalRewardPointsRedeemed?: number;
  usernameWithdrawLimitEmr?: number;
  appCodeWithdrawLimitEmr?: number;
  bigPaymentAlertEmr?: number;
  upiPayLimitEmr?: number; // Max single UPI payment on Bank Account or RuPay Credit Card
  lastInterestCreditedAt?: string;
  totalInterestEarnedEmr?: number;
  lastMovementAt?: string;
  transactions?: BankTransaction[];
  // Card fields (kind === 'card')
  bankAccountId?: string;
  bankDocId?: string;
  cardType?: CardType;
  cardNetwork?: CardNetwork;
  cardNumber?: string;
  cardLast4?: string;
  cardExpiry?: string;
  cardPinHash?: string; // Salted SHA-256 hash — required for Debit counter & Credit spend
  cardPinSet?: boolean;
  cardExpThresholdPct?: number; // 11-30 (default 20): % of total limit where EXP is required; PIN required at 50%
  cardWithdrawalLimitEmr?: number; // Debit: 70% of bank balance max; Credit: max 30% of creditLimitEmr
  transactionLimitEmr?: number; // Per-transaction card limit (Credit <= creditLimitEmr; Debit <= 5,000 EMR)
  quickPayEnabled?: boolean; // Visa & Mastercard only, disabled by default
  quickPayLimitEmr?: number; // Max 50% of transactionLimitEmr
  creditLimitEmr?: number; // Bank-assigned Spending Limit (Credit cards only)
  creditUsedEmr?: number;
  interestRatePct?: number; // Credit card monthly interest rate based on card network
  creditInterestAccruedEmr?: number; // Unpaid accrued credit card interest
  lastInterestAppliedAt?: string;
  upiCreditEnabled?: boolean;
  cardTierId?: string;
  cardTierName?: string;
  cardTierRank?: number;
  rewardTierId?: string;
  rewardTierName?: string;
  rewardTierRank?: number;
  rewardBoostPct?: number; // Extra cashback boost % (0-25) from card reward settings upgrade
  pointsPerEmr?: number; // Optional per-card override for points earned per 1 EMR spent (0-25)
  claimedTierRewardIds?: string[];
  // Merchant fields (kind === 'merchant')
  businessName?: string;
  businessCategory?: string;
  chainGroup?: string; // Store chain / group name (e.g. 'Starbara')
  managerCitizenDocIds?: string[]; // Citizens allowed to manage this business's map listings
  businessUpiId?: string;
  taxRatePct?: number;
  totalSalesEmr?: number;
  totalTaxAccruedEmr?: number;
  totalTaxPaidEmr?: number;
  cardTaxCollectedEmr?: number; // Card payment tax passed to customers
  cardTaxPaidEmr?: number; // Card payment tax absorbed by merchant
  fraudFlagged?: boolean; // Set by Bank Manager/Gov if business found fraudulent (unlocks Quick Pay refunds)
  fraudReason?: string;
  // Quick Pay / Tap-to-Pay fields (kind === 'quick_pay')
  cardId?: string;
  quickPayCode?: string; // 6-8 digit tap-to-pay code
  codeType?: 'OneTime' | 'Fixed';
  maxAmountEmr?: number;
  usesCount?: number;
  lastUsedAt?: string;
  lastMerchantName?: string;
  // Payment Number & Dynamic UPI Request fields (kind === 'payment_request')
  paymentNumber?: string; // Random 8-digit payment number
  payeeName?: string;
  payeeUpiId?: string;
  paymentNote?: string;
  requestedFromUpiId?: string;
  requestedFromCitizenDocId?: string;
  paidByCitizenDocId?: string;
  paidByName?: string;
  paidByBankDocId?: string;
  paidByCardLast4?: string;
  paidMethod?: string;
  paidTxId?: string;
  // Bank Request fields (kind === 'bank_request')
  requestType?: 'BranchTransfer' | 'WithdrawalCode' | 'FraudDispute' | 'AgentAccess';
  fromBranchCode?: string;
  toBranchCode?: string;
  toBranchName?: string;
  toAreaCode?: string;
  verificationCode?: string;
  requestedAmountEmr?: number;
  requestedAmountIon?: number;
  reason?: string;
  disputedTxId?: string;
  disputedAmountEmr?: number;
  disputeSourceType?: 'QuickPay' | 'CreditCard';
  fraudProof?: string;
  merchantId?: string;
  merchantDocId?: string;
  merchantName?: string;
  // Bank Alert fields (kind === 'bank_alert')
  alertType?:
    | 'BigPayment'
    | 'WithdrawalCode'
    | 'BranchChange'
    | 'CardActivity'
    | 'LimitChange'
    | 'FraudDispute'
    | 'InterestPayout'
    | 'PaymentRequest'
    | 'AgentAccess'
    | 'DepositMismatch'
    | 'CardReward'
    | 'OtpPin'
    | 'Withdrawal'
    | 'Deposit'
    | 'Transfer'
    | 'Security'
    | 'Bill'
    | 'Transit'
    | 'Account';
  severity?: 'info' | 'warning' | 'high';
  title?: string;
  message?: string;
  amountEmr?: number;
  read?: boolean;
  // Card Cashback & Mastercard Gamble fields (kind === 'card_cashback' | 'card_gamble')
  txId?: string;
  txAmountEmr?: number;
  ruleId?: string;
  ruleTitle?: string;
  rewardAmountEmr?: number;
  earnedAt?: string;
  payoutDueAt?: string;
  paidAt?: string;
  oddsPct?: number;
  outcome?: 'Won' | 'Lost';
  rollValue?: number;
  wheelAngleDeg?: number;
  refundTxId?: string;
  // Deposit Checker Chest -> Money Safe & Dual Mismatch Audit fields (kind === 'deposit_check')
  depositTxId?: string; // Matching teller DP- tag ID on physical bag / chest box
  chestStatus?: 'InChest' | 'InSafe' | 'HeldMismatch';
  verificationStatus?: 'PendingCheck' | 'RecheckRequired' | 'Verified' | 'ReversedMismatch' | 'Closed';
  depositAssetType?: 'EMR' | 'MAT' | 'MIXED';
  expectedEmr?: number;
  expectedMatIon?: number;
  creditedEmr?: number;
  creditedMatIon?: number;
  conversionApplied?: boolean;
  conversionFeePct?: number;
  conversionFeeEmr?: number;
  stacksUsed?: number;
  boxUsed?: boolean;
  expectedCountsSummary?: string;
  counted1Summary?: string;
  counted2Summary?: string;
  mismatchAttempts?: number;
  reversalTxId?: string;
  depositorCheckStatus?: 'Pending' | 'Responded';
  depositorResponse?: string;
  tellerCheckStatus?: 'Pending' | 'Responded';
  tellerResponse?: string;
  // Tax fields
  category?: 'Land' | 'Civic' | 'Transit' | 'Business';
  linkedPlotDocId?: string;
  amountIon?: number;
  status?:
    | 'Unpaid'
    | 'Paid'
    | 'Overdue'
    | 'Waived'
    | 'Active'
    | 'Pending'
    | 'Frozen'
    | 'Suspended'
    | 'Paused'
    | 'Revoked'
    | 'Approved'
    | 'Declined'
    | 'Used'
    | 'Expired'
    | 'Cancelled'
    | 'Refunded';
  paidCurrency?: string;
  // Scan fields
  checkpointCode?: string;
  lane?: string;
  workerUsername?: string;
  workerMark?: string;
  travelerUsername?: string;
  passCode?: string;
  fromArea?: string;
  toArea?: string;
  verdict?: string;
  // Provenance
  madeByMark?: string;
  approvedByMark?: string;
  approvalStatus?: ApprovalStatus;
}

export interface OperatorSession {
  type: 'worker' | 'agent';
  staffId?: string;
  officialMark: string; // e.g., MC-01-GOV-D3 (028) or MC-01-ATS-02
  username: string;
  displayName: string;
  rank: StaffRank | 'Agent Seller';
  linkedCitizenDocId?: string;
  roleId?: string;
  roleName?: string;
  allowedTools: ToolPermission[];
  allowedCheckpointCodes: string[];
  allowedLaneCodes: string[];
  canApproveGovWorker: boolean;
  canApproveOfficialGov: boolean;
  canDeleteOrTransfer: boolean;
  buildingId?: string;
  shopId?: string;
  instantApproval: boolean;
  handlesIntercity: boolean;
  assignedCheckpointCode?: string;
}

// ============================================================================
// Legal Docs (Physical Book Sign & CZ App E-Sign)
// ============================================================================

export type LegalDocSignMode = 'physical' | 'e_sign';
export type LegalDocPartyType = 'one_side' | 'two_side' | 'multiple';
export type LegalDocCreatorType = 'citizen' | 'business' | 'government';
export type LegalDocOwnerType = 'citizen' | 'business' | 'government';
export type LegalDocLinkedType =
  | 'CZ'
  | 'Plot'
  | 'Business'
  | 'Transaction'
  | 'Bill'
  | 'BankAccount'
  | 'Card'
  | 'Pass'
  | 'Gov'
  | 'Other';

export type LegalDocStatus =
  | 'Invalid_Incomplete'
  | 'Pending_Signatures'
  | 'Pending_Verification'
  | 'Valid'
  | 'Stopping'
  | 'Declined'
  | 'Revoked';

export type LegalDocLinkSymbol = '-' | '*' | '*#' | '*-#' | '*&_';

export type LegalDocValidityMode = 'date' | 'text' | 'none';

export interface LegalDocLinkedDoc {
  id: string;
  /** Single-entry link symbol: '-' (only that doc), '*' (no access, connected only), '*#' (all now), '*-#' (all now+future), '*&_' (everything linked). */
  linkSymbol?: LegalDocLinkSymbol;
  /** Short ID type code such as BK, CZ, PL, BZ, TX, BL, CD, PS, GO, OT. */
  targetIdCode?: string;
  /** Optional owning CZ ID scope (auto-filled when a specific Doc ID is chosen). */
  scopeCitizenDocId?: string;
  /** True when linkSymbol === '*' (connected/referenced only, no access granted). */
  noAccessOnlyConnected?: boolean;
  docType: LegalDocLinkedType;
  docId: string;
  label: string;
  ownerType: LegalDocOwnerType;
  ownerCitizenDocId?: string;
  ownerMerchantDocId?: string;
  ownerLabel: string;
  verified: boolean;
  verifiedStatus?: 'Pending' | 'Verified' | 'Declined';
  verifiedByMark?: string;
  verifiedAt?: string;
  verifyNote?: string;
}

export type LegalDocWildcardMode = '*#' | '*-#' | '*&_';

export interface LegalDocWildcardRule {
  id: string;
  mode: LegalDocWildcardMode;
  /** Raw notation entered, e.g. "*#BK", "*-# transactions of BK-C257-9829", "*&# CZ-MC02-8929". */
  expression: string;
  targetType: LegalDocLinkedType | 'ALL';
  targetDocId?: string;
  scopeCitizenDocId?: string;
  label: string;
  createdAt: string;
}

export interface LegalDocSigner {
  citizenDocId: string;
  username: string;
  roleLabel?: string;
  signed: boolean;
  signedAt?: string;
  signedVia?: 'cz_app' | 'physical_book';
  signatureText?: string;
  /** Exact verbatim words entered in the physical book in this person's sign section. */
  exactSignWords?: string;
  /** CZ App pre-checker result (mismatches never label as "Fake" — only flag as pending/not validated). */
  czSignCheckStatus?: 'Unchecked' | 'Matched' | 'Mismatch_Flagged';
  czSignCheckedAt?: string;
  czSignCheckedText?: string;
  /** 3-day dispute window ("Not My Sign") for physical book documents. */
  disputedBySigner?: boolean;
  disputedAt?: string;
  disputeReason?: string;
}

export interface LegalDocRecord {
  id: string;
  /** Auto-generated and locked once entered in the system (LG-PHY-... or LG-ESN-...). */
  docId: string;
  signMode: LegalDocSignMode;
  legalType: LegalDocPartyType;
  title: string;
  /** Main doc terms: can be a summarised version, or the full text if short. */
  info: string;
  /** Optional complete/long-form legal terms. */
  fullTerms?: string;
  /** Required validity rule: exact date, free-text condition (e.g. "till work is completed"), or none. */
  validityMode?: LegalDocValidityMode;
  validityValue?: string;
  /** For validityMode === 'text': whether the doc can also be stopped manually with a wait timer. */
  textCanBeStopped?: boolean;
  /** For validityMode === 'text': the selected Citizen (CZ) who must mark the condition completed to stop access. */
  completionApproverCitizenDocId?: string;
  completionApproverUsername?: string;
  conditionCompleted?: boolean;
  conditionCompletedAt?: string;
  conditionCompletionNote?: string;
  /** Required wait time (in minutes) after clicking Stop before this doc becomes Invalid. */
  stopDelayMinutes?: number;
  stopRequestedAt?: string;
  stopEffectiveAt?: string;
  stopRequestedByMark?: string;
  stopReason?: string;
  status: LegalDocStatus;
  // Creator metadata (auto-generated and locked once physical doc is entered)
  creatorType: LegalDocCreatorType;
  creatorId: string;
  creatorName: string;
  creatorLegalDocId?: string;
  creatorDocAprId?: string;
  // Physical sign book fields (only entered by Gov Worker in a Gov Office Building GO)
  enteredByGovWorker?: boolean;
  /** Immutable ISO timestamp stamped when the doc is entered into the digital system (anchors 3-day dispute window). */
  enteredInSystemAt?: string;
  govBuildingId?: string;
  govBuildingDocId?: string;
  govBuildingName?: string;
  bookRef?: string;
  exactPageLetters?: string;
  // Parties, linked documents, and live wildcard auto-link rules (*#, *-#, *&_)
  requiredSigners: LegalDocSigner[];
  linkedDocs: LegalDocLinkedDoc[];
  wildcardRules?: LegalDocWildcardRule[];
  // Provenance
  madeByMark: string;
  approvedByMark?: string;
  notes?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

// ============================================================================
// Messages (WhatsApp-style Text & Site-Item Sharing + GPay-style P2P Receipts)
// ============================================================================

export type CivicMessageKind = 'text' | 'share' | 'tx_receipt' | 'photo';

export type CivicMessageThreadType = 'dm' | 'group';

export type ChatEncryptionMode = 'none' | 'cz' | 'device';

export type ChatEncryptionTier = 'none' | 'cz' | 'device' | 'mixed';

export type ChatEncryptionLabel = 'Plain Text' | 'Using Encryption' | 'Using Encryption+';

export interface CitizenDeviceKeyEntry {
  deviceId: string;
  label: string;
  publicKeyJwk: string;
  fingerprint: string;
  updatedAt: string;
}

export interface P2pSignalRecord {
  id: string;
  threadId: string;
  participants: string[];
  senderCitizenDocId: string;
  recipientCitizenDocId: string;
  kind: 'ready' | 'offer' | 'answer' | 'ice' | 'photo_meta' | 'bye' | 'typing';
  payload: string;
  updatedAtIso: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export type CivicMessageShareType =
  | 'legal_doc'
  | 'bill'
  | 'plot'
  | 'pass'
  | 'merchant'
  | 'bank_account'
  | 'citizen'
  | 'transaction'
  | 'map_feature'
  | 'other';

export interface CivicMessageShare {
  itemType: CivicMessageShareType;
  docId: string;
  title: string;
  subtitle?: string;
  meta?: string;
}

export interface CivicMessageTx {
  txId: string;
  currency: 'EMR' | 'MAT';
  amountEmr?: number;
  amountIon?: number;
  methodLabel: string;
  fromBankDocId?: string;
  toBankDocId?: string;
  billDocId?: string;
  status: 'Completed' | 'Refunded';
  note?: string;
}

export interface CivicMessagePhoto {
  photoId: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  sentAtIso?: string;
}

export interface CivicMessageGroup {
  id: string;
  groupId: string;
  name: string;
  description?: string;
  creatorCitizenDocId: string;
  adminCitizenDocIds: string[];
  memberCitizenDocIds: string[];
  memberNames?: Record<string, string>;
  lastMessageAtIso?: string;
  lastMessagePreview?: string;
  createdAtIso: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface CivicMessage {
  id: string;
  threadId: string;
  threadType?: CivicMessageThreadType;
  groupId?: string;
  participants: string[];
  senderCitizenDocId: string;
  senderUsername: string;
  recipientCitizenDocId: string;
  recipientUsername: string;
  kind: CivicMessageKind;
  text?: string;
  sharedItem?: CivicMessageShare;
  txInfo?: CivicMessageTx;
  photoInfo?: CivicMessagePhoto;
  encrypted?: boolean;
  encryptionMode?: ChatEncryptionTier;
  encryptionLabel?: ChatEncryptionLabel;
  /** Short readable ID of the symmetric chat key used to encrypt this message (e.g. "38362_972"). */
  encryptionKeyId?: string;
  ciphertext?: string;
  iv?: string;
  wrappedKeys?: Record<string, string>;
  upgradeToPlusPending?: boolean;
  convertedToPlusAtIso?: string;
  readByRecipient: boolean;
  readByCitizenDocIds?: string[];
  readAt?: string;
  /** Map of citizenDocId (uppercase) -> emoji reaction (max 30 participants). */
  reactions?: Record<string, string>;
  /** Citizens who chose "Delete for me" — message stays in DB until remaining participants save it locally. */
  deletedForCitizenDocIds?: string[];
  /** Citizens who have archived this message locally after another participant deleted it for themselves. */
  archivedLocallyByCitizenDocIds?: string[];
  /** True when sent directly over WebRTC P2P DataChannel (never stored on server). */
  p2pDirect?: boolean;
  /** True when preserved strictly in local device archive after peer deleted from DB. */
  savedLocallyAfterPeerDelete?: boolean;
  createdAtIso: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export type ChatBackupEncryptionKind = 'passphrase_aes_gcm' | 'device_hybrid';

export interface ChatBackupRecord {
  id: string;
  backupId: string;
  citizenDocId: string;
  label?: string;
  messageCount: number;
  keyCount?: number;
  isAutoBackup?: boolean;
  deviceKeyFingerprint?: string;
  includesDeviceKey: boolean;
  encryptionKind: ChatBackupEncryptionKind;
  salt?: string;
  iv: string;
  wrappedKey?: string;
  iterations?: number;
  /** Base64 AES-GCM-256 ciphertext containing only encrypted message envelopes + keyring keys (unreadable in DB) */
  ciphertext: string;
  createdAtIso: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface ChatThreadKeyRecord {
  id: string;
  threadId: string;
  threadType: CivicMessageThreadType;
  groupId?: string;
  participants: string[];
  mode: ChatEncryptionMode;
  keyVersion: number;
  /** Short readable ID of this shared symmetric key (e.g. "38362_972"). */
  keyId?: string;
  codeFingerprint?: string;
  /** Map of czDocId (for 'cz') or czDocId#deviceId (for 'device') -> RSA-OAEP wrapped AES-256-GCM chat code. Never plaintext. */
  wrappedChatKeys: Record<string, string>;
  /** Participants / device IDs that confirmed saving this key locally (once all confirm, DB doc is deleted). */
  ackedByCitizenDocIds?: string[];
  ackedByDeviceIds?: string[];
  deliveryStatus?: 'pending' | 'received';
  /** True when this key belongs to one sender's independent mode in a split-encrypted DM. */
  isSplitKey?: boolean;
  ownerCitizenDocId?: string;
  updatedByCitizenDocId: string;
  createdAtIso: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface StoredSymmetricChatKey {
  keyId: string; // e.g. "38362_972"
  threadId: string; // base threadId (DM or group)
  scope: 'cz' | 'device';
  rawKeyB64: string; // 32-byte AES-256-GCM key in base64 (stored ONLY locally or inside encrypted backup)
  createdAtIso: string;
  sharedVia: 'db' | 'p2p' | 'self';
  /** True once at least one other device received & acknowledged this key. */
  peerAcked: boolean;
  /** True for sender-specific keys used in Split Encryption mode. */
  isSplitKey?: boolean;
  ownerCzDocId?: string;
}

export interface ChatThreadSplitSettings {
  splitEnabled: boolean;
  myOutgoingMode: ChatEncryptionMode;
}

export interface ChatAutoBackupConfig {
  enabled: boolean;
  encryptionKind: ChatBackupEncryptionKind;
  lastBackupAtIso?: string;
  lastMessageCount?: number;
}

