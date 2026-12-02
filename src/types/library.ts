export interface Book {
  id: string;
  barcode: string;
  isbn: string;
  book_name: string;
  author: string;
  publisher: string;
  category: string;
  edition: string;
  publication_year: number;
  language: string;
  description: string;
  book_image_path: string;
  total_quantity: number;
  available_quantity: number;
  shelf: string;
  row: string;
  section: string;
  dewey_call_number: string;
  call_number?: string;
  // Book Groups & Almaris
  group_id?: string | null;
  almari_id?: string | null;
  almari_code?: string | null;
  almari_name?: string | null;
  cupboard?: string | null;
  shelf_no?: number | null;
  placement_locked?: boolean;
  location_source?: string;
  date_added?: string; // YYYY-MM-DD local date
  title_roman?: string;
  author_roman?: string;
  title_sort?: string;
  author_sort?: string;
  search_text?: string;
  _searchKey?: string;
  accession_no?: string;
  place?: string;
  pages?: number;
  price?: number;
  binding?: string;
  source_remarks?: string;
  import_batch_id?: string;
  imported_at?: string;
  discipline?: string;
  status?: string;
  copies?: number;
  total_copies?: number;
  available_copies?: number;
  quantity?: number;
  copy_number?: number;
  copy_total_in_batch?: number;
  title?: string;
  dewey_call_no?: string;
  place_of_pub?: string;
  total_pages?: number;
  price_pkr?: number;
  sheet_write_state?: 'waiting' | 'written' | 'failed';
  sheet_write_error?: string;
  book_group_id?: string;
  is_checked_out?: boolean;
  active_loan_id?: string;
  borrower_name?: string;
  due_date?: string;
  sibling_total_copies?: number;
  sibling_available_copies?: number;
  copy_status?: CopyLifecycleStatus;
  created_at: string;
  updated_at: string;
  is_active: boolean;
}

export type CopyLifecycleStatus =
  | 'AVAILABLE'
  | 'REFERENCE_ONLY'
  | 'DAMAGED'
  | 'LOST'
  | 'UNDER_REPAIR';

export type BorrowerRole = 'Student' | 'Faculty' | 'Staff';
export type BorrowerStatus = 'active' | 'suspended' | 'left';

export interface Borrower {
  id: string;
  role: BorrowerRole;
  university_id: string;
  barcode: string; // same as university_id
  name: string;
  name_urdu?: string;
  father_name?: string; // Student only
  department: string;
  program: string; // e.g. BCS
  degree_level?: string; // BS, MS, MPhil, PhD, ADP, Other
  study_mode?: string; // Regular, Self-Finance, Evening
  session?: string; // e.g. FA23
  semester?: number | null; // 1-8
  roll_number?: string; // Student roll no
  designation?: string; // Faculty/Staff only
  employee_no?: string; // Faculty/Staff employee no
  blood_group?: string; // A+, A-, B+, B-, AB+, AB-, O+, O-, Unknown
  email?: string;
  phone: string; // Pakistani format normalized 03XX-XXXXXXX
  address?: string;
  photo_path?: string;
  photo_url?: string;
  photoUrl?: string;
  photoDataUrl?: string;
  photo?: string;
  borrow_limit: number; // Student 3, Faculty 10, Staff 5
  joined_date: string;
  valid_until?: string | null;
  status: BorrowerStatus;
  notes?: string;
  created_at: string;
  updated_at: string;
  is_active: boolean;

  // Backward compatibility fields
  student_id: string;
  class_name?: string;
}

export interface Transaction {
  id: string;
  book_id: string;
  borrower_id: string;
  book_name?: string;
  borrower_name?: string;
  barcode?: string;
  student_id?: string;
  action: 'ISSUE' | 'RETURN' | 'ADD' | 'REMOVE' | 'ADJUST';
  issue_date: string;
  issue_time?: string;
  due_date: string;
  return_date: string | null;
  return_time?: string | null;
  returned_at?: string | null;
  quantity: number;
  status: 'ACTIVE' | 'RETURNED' | 'OVERDUE';
  renewed_count?: number;
  renewed_at?: string;
  last_renewed_at?: string;
  fine_paid_pkr?: number;
  fine_waived_pkr?: number;
  fine_settled?: boolean;
  created_at: string;
  updated_at?: string;
}

export interface FineLedgerEntry {
  id: string;
  transaction_id: string;
  borrower_id: string;
  borrower_name: string;
  book_id: string;
  book_name: string;
  amount_pkr: number;
  action: 'PAYMENT' | 'WAIVER';
  operator: string;
  receipt_no: string;
  note?: string;
  created_at: string;
}

export interface HistoryEntry {
  id: string;
  action: string;
  description: string;
  barcode: string;
  book_id?: string;
  borrower_id?: string;
  user: string;
  created_at: string;
}

export interface RolePolicyRule {
  max_books: number;
  loan_days: number;
}

export interface UniversalCampusConfig {
  // 1. Institution Identity & Branding
  university_name: string;
  short_code: string;                  // 2–8 chars (e.g., "ULM", "NUST", "CU")
  library_department_name: string;     // e.g., "Central Campus Library"
  campus_address: string;
  phone: string;
  email: string;
  signatory_title: string;             // e.g., "Chief Librarian" / "Director of Libraries"
  signatory_signature_data_uri?: string; // Processed crisp Black & White transparent PNG data URI
  custom_logo_data_uri?: string;

  // 2. Currency & Fine Policy
  currency_code: string;               // e.g., "PKR", "USD", "GBP", "EUR", "AED", "SAR"
  currency_symbol: string;             // e.g., "Rs.", "$", "£", "€"
  fine_per_day: number;                // default 10
  max_unpaid_fine: number;             // default 500
  max_renewals: number;                // default 2

  // 3. Role Borrowing Limits & Loan Durations
  role_policies: {
    Student: RolePolicyRule;           // default { max_books: 3, loan_days: 14 }
    Faculty: RolePolicyRule;           // default { max_books: 10, loan_days: 30 }
    Staff: RolePolicyRule;             // default { max_books: 5, loan_days: 21 }
    Visitor: RolePolicyRule;           // default { max_books: 2, loan_days: 7 }
  };

  // 4. Academic Structure (Custom Dropdown Options)
  departments: string[];
  degree_levels: string[];             // e.g., ["BS", "MS", "MPhil", "PhD", "Diploma"]
  academic_sessions: string[];         // e.g., ["FA24", "SP25", "FA25", "SP26", "FA26"]

  // 5. Barcode, Numbering & Terminology
  barcode_prefix: string;              // e.g., "0092" or "CU"
  accession_prefix: string;            // e.g., "" or "ACC-"
  member_id_pattern: string;           // e.g., "{SHORTCODE}-{SESSION}-{ROLL}"
  storage_unit_label: 'Almari' | 'Cupboard' | 'Stack' | 'Rack';
  enable_rtl_secondary_fields: boolean; // Toggle Urdu / Arabic / Pashto secondary fields
  secondary_script_label: string;       // e.g., "Urdu", "Arabic", "Pashto", "Local"

  // 6. CR80 Smart ID Card Back Terms (4 editable lines)
  id_card_terms: string[];
}

export interface SystemSettings extends Partial<UniversalCampusConfig> {
  library_name: string;
  university_name: string;
  short_code?: string;
  library_department_name?: string;
  campus_address: string;
  phone: string;
  email: string;
  signatory_title?: string;
  signatory_signature_data_uri?: string;
  auto_submit_scan: boolean;
  scanner_sound: boolean;
  error_sound: boolean;
  db_path: string;
  wal_mode: boolean;
  station_id: string;
  currency_code?: string;
  currency_symbol?: string;
  fine_per_day?: number;
  fine_per_day_pkr?: number;
  max_unpaid_fine?: number;
  max_unpaid_fine_pkr?: number;
  max_renewals?: number;
  role_policies?: UniversalCampusConfig['role_policies'];
  departments?: string[];
  degree_levels?: string[];
  academic_sessions?: string[];
  operator_name?: string;
  admin_pin_hash?: string;
  barcode_prefix?: string;
  accession_prefix?: string;
  member_id_pattern?: string;
  storage_unit_label?: 'Almari' | 'Cupboard' | 'Stack' | 'Rack';
  enable_rtl_secondary_fields?: boolean;
  secondary_script_label?: string;
  id_card_terms?: string[];
  first_accession_number?: number; // Default 1
  customLogoDataUri?: string;
  custom_logo_data_uri?: string;
}

export interface LinkedSheetInfo {
  id: string;
  sheetName: string;
  sheetPath: string;
  isConnected: boolean;
  lastSynced: string | null;
  rowsRead: number;
  booksAdded: number;
  booksWaiting: number;
  lastWriteResult: string | null;
  isCloudFolder?: boolean;
  cloudProviderName?: string;
  storageKey?: string;
}

export interface ImportBatchRecord {
  id: string;
  filename: string;
  imported_at: string;
  total_rows: number;
  imported_count: number;
  skipped_count: number;
  warnings_count: number;
  book_ids: string[];
}

export type StorageMode = 'LOCAL_DISK' | 'USB_REMOVABLE' | 'NETWORK_SHARE' | 'BROWSER_SANDBOX';

export interface StorageLocationConfig {
  mode: StorageMode;
  folderPath: string;
  folderName: string;
  fileName: string;
  autoSaveToDisk: boolean;
  askOnStartup: boolean;
  isConfigured: boolean;
  lastSyncTimestamp?: string;
}

export type NavigationTab = 
  | 'catalog'
  | 'circulation'
  | 'borrowers'
  | 'reports'
  | 'scanner'
  | 'excel'
  | 'settings'
  | 'almaris';

// ============================================================================
// PART A: BOOK GROUPS & ALMARIS (الماری) TYPES
// ============================================================================

export interface BookGroup {
  id: string;
  name_en: string;
  name_ur: string;
  color: string;
  sort_order: number;
  is_active: boolean;
  match_category?: string; // Optional suggestion rule: category name to match
  match_language?: string; // Optional suggestion rule: language to match
  created_at?: string;
  updated_at?: string;
}

export interface AlmariShelf {
  almari_id: string;
  shelf_no: number;
  capacity: number;
}

export interface Almari {
  id: string;
  code: string; // A-01, A-02...
  name_en: string;
  name_ur: string;
  shelf_count: number;
  books_per_shelf: number; // Guidance capacity
  approx_capacity?: number;
  location?: string;
  location_note?: string;
  category?: string;
  notes?: string;
  is_active: boolean;
  name_locked?: boolean;
  auto_created?: boolean;
  plan_key?: string;
  shelves?: AlmariShelf[];
  created_at?: string;
  updated_at?: string;
}

export interface AlmariGroup {
  id: string;
  almari_id: string;
  group_id: string;
}

export interface BookLocationHistory {
  id: string;
  book_id: string;
  from: string; // e.g. "Unassigned" or "A-01, Shelf 2"
  to: string; // e.g. "A-06, Shelf 3"
  moved_at: string;
  reason?: string;
  batch_id?: string;
  round_no?: number;
}

export interface AlmariPlanEntry {
  key: string;
  name_en: string;
  name_ur: string;
  group_names_en: string[]; // matching group names
  default_shelves?: number;
  default_capacity_per_shelf?: number;
}

export interface ImportJobRoundRecord {
  round_no: number;
  rows_in_round: number;
  books_imported: number;
  books_arranged: number;
  start_time: string;
  end_time: string;
  duration_ms: number;
  status: 'done' | 'running' | 'failed' | 'rolled_back';
  placed_summary?: Record<string, number>; // almari_id -> count
}

export interface ImportJob {
  id: string;
  file_hash: string;
  file_name: string;
  total_rows: number;
  next_row: number;
  rounds_done: number;
  total_rounds: number;
  round_size: number;
  status: 'pending' | 'running' | 'paused' | 'completed' | 'cancelled' | 'failed';
  auto_arrange: boolean;
  pause_after_round: boolean;
  created_at: string;
  updated_at: string;
  round_history: ImportJobRoundRecord[];
  all_imported_book_ids: string[];
  created_almari_ids: string[];
  error_message?: string;
}

