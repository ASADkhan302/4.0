import { Book, Borrower, Transaction, HistoryEntry, SystemSettings, UniversalCampusConfig } from '../types/library';

const RAW_INITIAL_BOOKS: Omit<Book, 'title_sort' | 'author_sort' | 'search_text'>[] = [];

export const INITIAL_BOOKS: Book[] = [];

export const INITIAL_BORROWERS: Borrower[] = [];

export const INITIAL_TRANSACTIONS: Transaction[] = [];

export const INITIAL_HISTORY: HistoryEntry[] = [];

export const DEFAULT_UNIVERSAL_CONFIG: UniversalCampusConfig = {
  // 1. Institution Identity & Branding
  university_name: 'University Library Management System',
  short_code: 'UCL',
  library_department_name: 'Central Campus Library',
  campus_address: 'Main Campus',
  phone: '',
  email: 'library@university.edu',
  signatory_title: 'Chief Librarian',
  custom_logo_data_uri: undefined,

  // 2. Currency & Fine Policy
  currency_code: 'PKR',
  currency_symbol: 'Rs.',
  fine_per_day: 10,
  max_unpaid_fine: 500,
  max_renewals: 2,

  // 3. Role Borrowing Limits & Loan Durations
  role_policies: {
    Student: { max_books: 3, loan_days: 14 },
    Faculty: { max_books: 10, loan_days: 30 },
    Staff: { max_books: 5, loan_days: 21 },
    Visitor: { max_books: 2, loan_days: 7 },
  },

  // 4. Academic Structure
  departments: [
    'Computer Science',
    'Information Technology',
    'English Literature',
    'Political Science',
    'Mathematics',
    'Physics',
    'Chemistry',
    'Management Sciences',
    'Economics',
    'Education',
    'Islamic Studies',
    'Botany & Zoology',
    'Law',
    'Administration',
  ],
  degree_levels: ['BS', 'MS', 'MPhil', 'PhD', 'Diploma'],
  academic_sessions: ['FA24', 'SP25', 'FA25', 'SP26', 'FA26'],

  // 5. Barcode, Numbering & Terminology
  barcode_prefix: 'UCL',
  accession_prefix: '',
  member_id_pattern: '{SHORTCODE}-{SESSION}-{ROLL}',
  storage_unit_label: 'Almari',
  enable_rtl_secondary_fields: true,
  secondary_script_label: 'Urdu',

  // 6. CR80 Smart ID Card Back Terms
  id_card_terms: [
    'This card is non-transferable and must be presented at circulation desk.',
    'Report lost/stolen cards immediately to prevent unauthorized borrowing.',
    'Overdue fine: {CURRENCY} {FINE}/day per item. Lost items charged at replacement cost.',
    'Property of the University Library. Must be returned upon graduation/clearance.',
  ],
};

export const INITIAL_SETTINGS: SystemSettings = {
  ...DEFAULT_UNIVERSAL_CONFIG,
  library_name: DEFAULT_UNIVERSAL_CONFIG.library_department_name,
  fine_per_day_pkr: DEFAULT_UNIVERSAL_CONFIG.fine_per_day,
  max_unpaid_fine_pkr: DEFAULT_UNIVERSAL_CONFIG.max_unpaid_fine,
  customLogoDataUri: DEFAULT_UNIVERSAL_CONFIG.custom_logo_data_uri,
  auto_submit_scan: true,
  scanner_sound: true,
  error_sound: true,
  db_path: 'Documents\\Library Data\\library.db',
  wal_mode: true,
  station_id: 'LMS-WIN-01',
  first_accession_number: 1,
};
