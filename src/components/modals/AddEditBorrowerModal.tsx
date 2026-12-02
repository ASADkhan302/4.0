import React, { useState, useEffect, useRef, useMemo } from 'react';
import { createPortal } from 'react-dom';
import { 
  X, 
  UserCheck, 
  UserPlus, 
  AlertCircle, 
  Upload, 
  Trash2, 
  Sparkles, 
  AlertTriangle,
  ArrowRight,
  Copy,
  ExternalLink,
  CreditCard,
  ChevronDown,
  ChevronUp,
} from 'lucide-react';
import { Borrower, BorrowerRole, BorrowerStatus } from '../../types/library';
import CustomSelect from '../ui/CustomSelect';
import { MemberCard } from '../cards/MemberCard';
import { PhotoCropModal } from '../shared/PhotoCropModal';
import { resolveMemberCardStanding } from '../../utils/memberStanding';
import { notifyGlassToast } from '../ui/LiquidGlassToast';
import { getSanitizedShortCode, useSystemSettings } from '../../utils/themeTransition';
import { getLocalTodayIso, getRolePolicy } from '../../utils/circulationRules';
import { Button } from '../ui/cnippet-button';

interface AddEditBorrowerModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSave: (borrowerData: Omit<Borrower, 'id' | 'created_at' | 'updated_at' | 'is_active'>) => { success: boolean; message: string; borrower?: Borrower; existingBorrowerId?: string };
  onUpdate?: (id: string, updates: Partial<Borrower>) => { success: boolean; message: string; borrower?: Borrower };
  borrowerToEdit?: Borrower | null;
  allBorrowers: Borrower[];
  onOpenExisting?: (borrowerId: string) => void;
  onCreated?: (borrower: Borrower) => void;
  onIssueCard?: (borrower: Borrower) => void;
}

const DEFAULT_DEPARTMENTS = [
  'Computer Science',
  'Law',
  'Education',
  'Physics',
  'Mathematics',
  'Chemistry',
  'English',
  'Islamic Studies',
  'Management Sciences',
  'Civil Engineering'
];

const FACULTY_STAFF_DESIGNATIONS = [
  'Professor',
  'Associate Professor',
  'Assistant Professor',
  'Lecturer',
  'Visiting Faculty',
  'Librarian',
  'Assistant Librarian',
  'Lab Engineer',
  'Clerk',
  'Senior Clerk',
  'Other'
];

const DEGREE_LEVELS = ['BS', 'MS', 'MPhil', 'PhD', 'ADP', 'Other'];
const STUDY_MODES = [
  { value: 'Regular', label: 'Regular (Reg)' },
  { value: 'Self-Finance', label: 'Self-Finance (SF)' },
  { value: 'Evening', label: 'Evening (Eve)' }
];
const BLOOD_GROUPS = ['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-', 'Unknown'];

const DRAFT_STORAGE_KEY = 'ulm_borrower_form_draft_v3';
const LAST_SAVED_VALUES_KEY = 'ulm_borrower_last_saved_fields_v2';

// Helper to calculate student valid until date: 30 June of (Session Year + Duration)
function computeStudentValidUntil(sessionStr: string, degree: string): string {
  let startYear = new Date().getFullYear();
  const match = (sessionStr || '').match(/(\d{2,4})/);
  if (match) {
    const val = parseInt(match[1], 10);
    if (val < 100) {
      startYear = 2000 + val;
    } else {
      startYear = val;
    }
  }
  let duration = 4;
  const upperDeg = (degree || '').trim().toUpperCase();
  if (upperDeg === 'ADP' || upperDeg === 'MS' || upperDeg === 'MPHIL') {
    duration = 2;
  } else if (upperDeg === 'PHD') {
    duration = 3;
  } else if (upperDeg === 'BS') {
    duration = 4;
  }
  const endYear = startYear + duration;
  return `${endYear}-06-30`;
}

export const AddEditBorrowerModal: React.FC<AddEditBorrowerModalProps> = ({
  isOpen,
  onClose,
  onSave,
  onUpdate,
  borrowerToEdit,
  allBorrowers,
  onOpenExisting,
  onCreated,
  onIssueCard,
}) => {
  const isEditMode = Boolean(borrowerToEdit);
  const sysSettings = useSystemSettings();
  const shortCode = getSanitizedShortCode();
  const showRtlField = sysSettings.enable_rtl_secondary_fields !== false;
  const secondaryScriptLabel = (sysSettings.secondary_script_label || 'Urdu').trim() || 'Urdu';

  const departmentOptions = useMemo(() => {
    const base =
      Array.isArray(sysSettings.departments) && sysSettings.departments.length > 0
        ? sysSettings.departments
        : DEFAULT_DEPARTMENTS;
    return base;
  }, [sysSettings.departments]);

  const degreeLevelOptions = useMemo(() => {
    const base =
      Array.isArray(sysSettings.degree_levels) && sysSettings.degree_levels.length > 0
        ? sysSettings.degree_levels
        : DEGREE_LEVELS;
    return Array.from(new Set([...base, 'Other']));
  }, [sysSettings.degree_levels]);

  const sessionOptions = useMemo(() => {
    return Array.isArray(sysSettings.academic_sessions) && sysSettings.academic_sessions.length > 0
      ? sysSettings.academic_sessions
      : ['FA24', 'SP25', 'FA25', 'SP26', 'FA26'];
  }, [sysSettings.academic_sessions]);

  const defaultDept = departmentOptions[0] || 'General';
  const defaultDegree = degreeLevelOptions[0] || 'BS';
  const defaultSession = sessionOptions[sessionOptions.length - 1] || 'FA26';
  const defaultStudentLimit = getRolePolicy('Student', sysSettings).max_books;

  // Form Fields
  const [role, setRole] = useState<BorrowerRole>('Student');
  const [universityId, setUniversityId] = useState('');
  const [name, setName] = useState('');
  const [nameUrdu, setNameUrdu] = useState('');
  const [fatherName, setFatherName] = useState('');
  const [department, setDepartment] = useState(defaultDept);
  const [customDept, setCustomDept] = useState('');
  
  // Student Specific
  const [rollNumber, setRollNumber] = useState('');
  const [degreeLevel, setDegreeLevel] = useState(defaultDegree);
  const [studyMode, setStudyMode] = useState('Regular');
  const [program, setProgram] = useState(defaultDept);
  const [session, setSession] = useState(defaultSession);
  const [semester, setSemester] = useState<number>(1);

  // Faculty / Staff Specific
  const [employeeNo, setEmployeeNo] = useState('');
  const [designation, setDesignation] = useState('Assistant Professor');

  // General Fields
  const [bloodGroup, setBloodGroup] = useState('Unknown');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [address, setAddress] = useState('');
  const [photoUrl, setPhotoUrl] = useState('');
  const [joinedDate, setJoinedDate] = useState(() => getLocalTodayIso());
  const [validUntil, setValidUntil] = useState('');
  const [borrowLimit, setBorrowLimit] = useState(defaultStudentLimit);
  const [status, setStatus] = useState<BorrowerStatus>('active');
  const [notes, setNotes] = useState('');

  // UI & Validation States
  const [idPatternWarning, setIdPatternWarning] = useState<string | null>(null);
  const [duplicateError, setDuplicateError] = useState<{ message: string; existingId?: string; existingName?: string } | null>(null);
  const [samePersonWarning, setSamePersonWarning] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);

  // Live Card Preview States
  const [previewSide, setPreviewSide] = useState<'front' | 'back'>('front');
  const [showMobilePreview, setShowMobilePreview] = useState(false);

  // Photo Crop Modal & Dropzone State
  const [rawPhotoToCrop, setRawPhotoToCrop] = useState<string | null>(null);
  const [isCropModalOpen, setIsCropModalOpen] = useState(false);
  const [isPhotoDragActive, setIsPhotoDragActive] = useState(false);

  // Last entered values (for "Save & Next" & "Same as above")
  const [lastSaved, setLastSaved] = useState<Record<string, any>>(() => {
    try {
      const data = localStorage.getItem(LAST_SAVED_VALUES_KEY);
      return data ? JSON.parse(data) : {};
    } catch {
      return {};
    }
  });

  const photoInputRef = useRef<HTMLInputElement | null>(null);
  const modalBodyRef = useRef<HTMLDivElement | null>(null);

  // Load draft or populate for edit
  useEffect(() => {
    if (!isOpen) return;

    if (borrowerToEdit) {
      setRole(borrowerToEdit.role || 'Student');
      setUniversityId(borrowerToEdit.university_id || borrowerToEdit.student_id || '');
      setName(borrowerToEdit.name || '');
      setNameUrdu(borrowerToEdit.name_urdu || '');
      setFatherName(borrowerToEdit.father_name || '');
      setDepartment((borrowerToEdit.department || '').trim() || defaultDept);
      setRollNumber(borrowerToEdit.roll_number || '');
      setDegreeLevel(borrowerToEdit.degree_level || defaultDegree);
      setStudyMode(borrowerToEdit.study_mode || 'Regular');
      setProgram(borrowerToEdit.program || '');
      setSession(borrowerToEdit.session || '');
      setSemester(borrowerToEdit.semester || 1);
      setEmployeeNo(borrowerToEdit.employee_no || '');
      setDesignation(borrowerToEdit.designation || 'Assistant Professor');
      setBloodGroup(borrowerToEdit.blood_group || 'Unknown');
      setPhone(borrowerToEdit.phone || '');
      setEmail(borrowerToEdit.email || '');
      setAddress(borrowerToEdit.address || '');
      setPhotoUrl(
        borrowerToEdit.photo_url ||
          borrowerToEdit.photo_path ||
          borrowerToEdit.photoDataUrl ||
          borrowerToEdit.photoUrl ||
          borrowerToEdit.photo ||
          ''
      );
      setJoinedDate(borrowerToEdit.joined_date || getLocalTodayIso());
      setValidUntil(borrowerToEdit.valid_until || '');
      setBorrowLimit(borrowerToEdit.borrow_limit || (borrowerToEdit.role === 'Faculty' ? 10 : borrowerToEdit.role === 'Staff' ? 5 : 3));
      setStatus(borrowerToEdit.status || 'active');
      setNotes(borrowerToEdit.notes || '');
      setDuplicateError(null);
      setSamePersonWarning(null);
      setFormError(null);
    } else {
      // Check saved draft
      try {
        const draftStr = localStorage.getItem(DRAFT_STORAGE_KEY);
        if (draftStr) {
          const draft = JSON.parse(draftStr);
          setRole(draft.role || 'Student');
          setUniversityId(draft.universityId || '');
          setName(draft.name || '');
          setNameUrdu(draft.nameUrdu || '');
          setFatherName(draft.fatherName || '');
          setDepartment((draft.department || '').trim() || defaultDept);
          setRollNumber(draft.rollNumber || '');
          setDegreeLevel(draft.degreeLevel || defaultDegree);
          setStudyMode(draft.studyMode || 'Regular');
          setProgram((draft.program || '').trim() || defaultDept);
          setSession(draft.session || defaultSession);
          setSemester(draft.semester || 1);
          setEmployeeNo(draft.employeeNo || '');
          setDesignation(draft.designation || 'Assistant Professor');
          setBloodGroup(draft.bloodGroup || 'Unknown');
          setPhone(draft.phone || '');
          setEmail(draft.email || '');
          setAddress(draft.address || '');
          setPhotoUrl(draft.photoUrl || '');
          setJoinedDate(draft.joinedDate || getLocalTodayIso());
          setValidUntil(draft.validUntil || computeStudentValidUntil(draft.session || defaultSession, draft.degreeLevel || defaultDegree));
          setBorrowLimit(draft.borrowLimit || defaultStudentLimit);
          setStatus(draft.status || 'active');
          setNotes(draft.notes || '');
          setDuplicateError(null);
          setSamePersonWarning(null);
          setFormError(null);
        } else {
          resetNewForm();
        }
      } catch {
        resetNewForm();
      }
    }
  }, [isOpen, borrowerToEdit]);

  const resetNewForm = () => {
    setRole('Student');
    setUniversityId('');
    setName('');
    setNameUrdu('');
    setFatherName('');
    setDepartment(defaultDept);
    setRollNumber('');
    setDegreeLevel(defaultDegree);
    setStudyMode('Regular');
    setProgram(defaultDept);
    setSession(defaultSession);
    setSemester(1);
    setEmployeeNo('');
    setDesignation('Assistant Professor');
    setBloodGroup('Unknown');
    setPhone('');
    setEmail('');
    setAddress('');
    setPhotoUrl('');
    setJoinedDate(getLocalTodayIso());
    setValidUntil(computeStudentValidUntil(defaultSession, defaultDegree));
    setBorrowLimit(getRolePolicy('Student', sysSettings).max_books);
    setStatus('active');
    setNotes('');
    setDuplicateError(null);
    setSamePersonWarning(null);
    setFormError(null);
  };

  // Auto-compute valid until when session or degree level changes in student mode (if user hasn't typed a custom override)
  const handleSessionChange = (newSession: string) => {
    setSession(newSession);
    if (role === 'Student' && !borrowerToEdit) {
      setValidUntil(computeStudentValidUntil(newSession, degreeLevel));
    }
  };

  const handleDegreeLevelChange = (newDegree: string) => {
    setDegreeLevel(newDegree);
    if (role === 'Student' && !borrowerToEdit) {
      setValidUntil(computeStudentValidUntil(session, newDegree));
    }
  };

  // Save draft on change when adding new
  useEffect(() => {
    if (!isOpen || isEditMode) return;
    const draft = {
      role,
      universityId,
      name,
      nameUrdu,
      fatherName,
      department,
      rollNumber,
      degreeLevel,
      studyMode,
      program,
      session,
      semester,
      employeeNo,
      designation,
      bloodGroup,
      phone,
      email,
      address,
      photoUrl,
      joinedDate,
      validUntil,
      borrowLimit,
      status,
      notes,
    };
    try {
      localStorage.setItem(DRAFT_STORAGE_KEY, JSON.stringify(draft));
    } catch {
      // ignore
    }
  }, [
    isOpen,
    isEditMode,
    role,
    universityId,
    name,
    nameUrdu,
    fatherName,
    department,
    rollNumber,
    degreeLevel,
    studyMode,
    program,
    session,
    semester,
    employeeNo,
    designation,
    bloodGroup,
    phone,
    email,
    address,
    photoUrl,
    joinedDate,
    validUntil,
    borrowLimit,
    status,
    notes,
  ]);

  // Adjust default limit from Universal Role Policies when role changes
  const handleRoleChange = (newRole: BorrowerRole) => {
    setRole(newRole);
    if (!isEditMode) {
      const policy = getRolePolicy(newRole, sysSettings);
      setBorrowLimit(policy.max_books);
      if (newRole === 'Faculty' || newRole === 'Staff') {
        setValidUntil('');
      } else {
        setValidUntil(computeStudentValidUntil(session, degreeLevel));
      }
    }
  };

  // Auto-fill Session and Program from University ID pattern
  const handleUniversityIdChange = (raw: string) => {
    setUniversityId(raw);
    setDuplicateError(null);

    const trimmed = raw.trim();
    if (!trimmed) {
      setIdPatternWarning(null);
      return;
    }

    const shortCode = (sysSettings.short_code || getSanitizedShortCode() || 'LIB').toUpperCase();
    const escapedCode = shortCode.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const idPattern = new RegExp(`^${escapedCode}-([A-Z]{2}\\d{2})-([A-Z]+)-(\\d{3,4})$`, 'i');
    const match = trimmed.match(idPattern);
    if (match) {
      setIdPatternWarning(null);
      if (role === 'Student') {
        const detectedSession = match[1].toUpperCase();
        const detectedProgram = match[2].toUpperCase();
        setSession(detectedSession);
        setProgram(detectedProgram);
        setValidUntil(computeStudentValidUntil(detectedSession, degreeLevel));
      }
    } else {
      setIdPatternWarning(`Format note: Standard student ID follows pattern ${shortCode}-FA26-BCS-042 (Faculty & Staff IDs may vary).`);
    }

    // Live duplicate check
    const existing = allBorrowers.find(
      b => (b.university_id || b.student_id || '').trim().toUpperCase() === trimmed.toUpperCase() && 
           b.status !== 'left' &&
           (!borrowerToEdit || b.id !== borrowerToEdit.id)
    );
    if (existing) {
      setDuplicateError({
        message: `Already exists: ${existing.name}`,
        existingId: existing.id,
        existingName: existing.name
      });
    }
  };

  // Name & Phone similarity warning
  useEffect(() => {
    if (!name.trim() || !phone.trim()) {
      setSamePersonWarning(null);
      return;
    }
    const cleanPhone = phone.replace(/\D/g, '');
    if (cleanPhone.length >= 7) {
      const match = allBorrowers.find(
        b => (b.name || '').toLowerCase().trim() === name.toLowerCase().trim() &&
             (b.phone || '').replace(/\D/g, '') === cleanPhone &&
             (!borrowerToEdit || b.id !== borrowerToEdit.id)
      );
      if (match) {
        setSamePersonWarning(`Notice: A borrower with name "${match.name}" and phone "${match.phone}" is already in database (${match.university_id}).`);
      } else {
        setSamePersonWarning(null);
      }
    } else {
      setSamePersonWarning(null);
    }
  }, [name, phone, allBorrowers, borrowerToEdit]);

  // Validate & read portrait image via FileReader (Data URL) and open 4:5 Cropper Portal
  const processSelectedPhotoFile = (file?: File | null) => {
    if (!file) return;
    if (!file.type || !file.type.startsWith('image/')) {
      notifyGlassToast({
        type: 'danger',
        title: 'Invalid Photo File',
        message: 'Please choose a valid JPG, PNG, or WebP portrait image.',
      });
      return;
    }

    const reader = new FileReader();
    reader.onload = (event) => {
      const rawData = typeof event.target?.result === 'string' ? event.target.result : '';
      if (!rawData) {
        notifyGlassToast({
          type: 'danger',
          title: 'Photo Load Failed',
          message: 'Could not read the selected image file. Please try another photo.',
        });
        return;
      }
      setRawPhotoToCrop(rawData);
      setIsCropModalOpen(true);
    };
    reader.onerror = () => {
      notifyGlassToast({
        type: 'danger',
        title: 'Photo Load Failed',
        message: 'Could not read the selected image file. Please try another photo.',
      });
    };
    reader.readAsDataURL(file);
  };

  const handlePhotoFileSelected = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    // Reset input immediately so re-selecting the same photo always triggers onChange
    e.target.value = '';
    processSelectedPhotoFile(file);
  };

  const handlePhotoDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setIsPhotoDragActive(false);
    const file = e.dataTransfer?.files?.[0];
    processSelectedPhotoFile(file);
  };

  // "Same as above" helper: copies value from last saved entry
  const applySameAsAbove = (field: string) => {
    if (field in lastSaved && lastSaved[field] !== undefined) {
      const val = lastSaved[field];
      if (field === 'role') handleRoleChange(val);
      else if (field === 'department') setDepartment(val);
      else if (field === 'degreeLevel') handleDegreeLevelChange(val);
      else if (field === 'studyMode') setStudyMode(val);
      else if (field === 'program') setProgram(val);
      else if (field === 'session') handleSessionChange(val);
      else if (field === 'semester') setSemester(val);
      else if (field === 'bloodGroup') setBloodGroup(val);
      else if (field === 'validUntil') setValidUntil(val);
      else if (field === 'borrowLimit') setBorrowLimit(val);
      else if (field === 'designation') setDesignation(val);
      else if (field === 'address') setAddress(val);
    }
  };

  // Universal phone normalizer (preserves Pakistani 03XX-XXXXXXX auto-format, accepts any international format)
  const normalizePhoneNumber = (raw: string): string => {
    const trimmed = raw.trim();
    if (!trimmed) return '';
    let digits = trimmed.replace(/\D/g, '');
    if (digits.startsWith('0092') && digits.length === 14) {
      digits = '0' + digits.substring(4);
    } else if (digits.startsWith('92') && digits.length === 12) {
      digits = '0' + digits.substring(2);
    }
    if (digits.length === 11 && digits.startsWith('03')) {
      return `${digits.substring(0, 4)}-${digits.substring(4)}`;
    }
    return trimmed;
  };

  const reportValidationError = (message: string, title: string = 'Check Required Fields') => {
    setFormError(message);
    modalBodyRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
    notifyGlassToast({
      type: 'warning',
      title,
      message,
    });
  };

  // Collect & Validate
  const handleSave = (mode: 'save' | 'saveAndNext' | 'saveAndCard' = 'save') => {
    setFormError(null);

    if (!universityId.trim()) {
      reportValidationError('University ID is required.');
      return;
    }
    if (!name.trim()) {
      reportValidationError('Full Name is required.');
      return;
    }

    const resolvedDepartment = department.trim() || defaultDept;
    if (!resolvedDepartment) {
      reportValidationError('Department is required.');
      return;
    }

    // Universal flexible phone validation (optional; if provided, accept 7–16 digits in any international/local format)
    const trimmedPhone = phone.trim();
    const phoneDigits = trimmedPhone.replace(/\D/g, '');
    if (trimmedPhone && (phoneDigits.length < 7 || phoneDigits.length > 16)) {
      reportValidationError('Please enter a valid phone number (7 to 16 digits), or leave it blank.');
      return;
    }
    const normPhone = normalizePhoneNumber(trimmedPhone);

    // Email validation
    if (email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      reportValidationError('Please enter a valid university email address.');
      return;
    }

    // Check duplicate ID again
    const dup = allBorrowers.find(
      b => (b.university_id || b.student_id || '').trim().toUpperCase() === universityId.trim().toUpperCase() &&
           b.status !== 'left' &&
           (!borrowerToEdit || b.id !== borrowerToEdit.id)
    );
    if (dup) {
      const dupMsg = `University ID "${universityId.trim().toUpperCase()}" is already assigned to ${dup.name}.`;
      setDuplicateError({
        message: `Already exists: ${dup.name}`,
        existingId: dup.id,
        existingName: dup.name
      });
      reportValidationError(dupMsg, 'Duplicate University ID');
      return;
    }

    const borrowerPayload = {
      role,
      university_id: universityId.trim().toUpperCase(),
      barcode: universityId.trim().toUpperCase(),
      name: name.trim(),
      name_urdu: nameUrdu.trim() || undefined,
      father_name: role === 'Student' ? fatherName.trim() : undefined,
      department: resolvedDepartment,
      roll_number: role === 'Student' ? (rollNumber.trim() || undefined) : undefined,
      degree_level: role === 'Student' ? degreeLevel : undefined,
      study_mode: role === 'Student' ? studyMode : undefined,
      program: role === 'Student' ? program.trim() : (role === 'Faculty' ? 'Faculty' : 'Staff'),
      session: role === 'Student' ? session.trim().toUpperCase() : undefined,
      semester: role === 'Student' ? semester : null,
      employee_no: role !== 'Student' ? (employeeNo.trim() || undefined) : undefined,
      designation: role !== 'Student' ? designation.trim() : undefined,
      blood_group: bloodGroup !== 'Unknown' ? bloodGroup : undefined,
      phone: normPhone,
      email: email.trim() || undefined,
      address: address.trim() || undefined,
      photo_url: photoUrl || undefined,
      joined_date: joinedDate || getLocalTodayIso(),
      valid_until: validUntil ? validUntil : null,
      borrow_limit: borrowLimit,
      status,
      notes: notes.trim() || undefined,
      student_id: universityId.trim().toUpperCase(),
    };

    if (isEditMode && borrowerToEdit && onUpdate) {
      const res = onUpdate(borrowerToEdit.id, borrowerPayload);
      if (!res.success) {
        setFormError(res.message);
        modalBodyRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
        return;
      }
      onClose();
    } else {
      const res = onSave(borrowerPayload);
      if (!res.success) {
        setFormError(res.message);
        modalBodyRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
        if (res.existingBorrowerId) {
          setDuplicateError({
            message: res.message,
            existingId: res.existingBorrowerId
          });
        }
        return;
      }

      // Save fields to memory for "Save & Next" and "Same as above"
      const remembered = {
        role,
        department: resolvedDepartment,
        degreeLevel,
        studyMode,
        program,
        session,
        semester,
        bloodGroup,
        validUntil,
        borrowLimit,
        designation,
        address,
      };
      setLastSaved(remembered);
      try {
        localStorage.setItem(LAST_SAVED_VALUES_KEY, JSON.stringify(remembered));
      } catch {
        // ignore
      }

      try {
        localStorage.removeItem(DRAFT_STORAGE_KEY);
      } catch {
        // ignore
      }

      if (mode === 'saveAndNext') {
        setUniversityId('');
        setName('');
        setNameUrdu('');
        setRollNumber('');
        setEmployeeNo('');
        setFatherName('');
        setPhone('');
        setEmail('');
        setPhotoUrl('');
        setRawPhotoToCrop(null);
        setIsCropModalOpen(false);
        setNotes('');
        setDuplicateError(null);
        setSamePersonWarning(null);
        setFormError(null);
        modalBodyRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
      } else if (mode === 'saveAndCard') {
        onClose();
        if (res.borrower) {
          if (onIssueCard) {
            onIssueCard(res.borrower);
          } else if (onCreated) {
            onCreated(res.borrower);
          }
        }
      } else {
        if (res.borrower && onCreated) {
          onCreated(res.borrower);
        }
        onClose();
      }
    }
  };

  // Keyboard navigation: Enter = "Save & Next" when adding (paused while photo cropper is open)
  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (isCropModalOpen) return;
    if (e.key === 'Enter' && (e.target as HTMLElement).tagName !== 'TEXTAREA') {
      e.preventDefault();
      if (isEditMode) {
        handleSave('save');
      } else {
        handleSave('saveAndNext');
      }
    } else if (e.key === 'Escape') {
      onClose();
    }
  };

  // Live Card Preview Data Object
  const previewMember: Borrower = useMemo(() => {
    const shortCode = (sysSettings.short_code || getSanitizedShortCode() || 'LIB').toUpperCase();
    const uid = universityId.trim().toUpperCase() || `${shortCode}-FA26-BCS-042`;
    return {
      id: borrowerToEdit?.id || 'temp-preview',
      role,
      university_id: uid,
      barcode: uid,
      name: name.trim() || 'Muhammad Bilal Ahmad',
      name_urdu: nameUrdu.trim(),
      father_name: fatherName.trim(),
      department: department.trim() || 'Computer Science',
      roll_number: role === 'Student' ? (rollNumber.trim() || 'BSCS-23-42') : undefined,
      degree_level: degreeLevel,
      study_mode: studyMode,
      program: role === 'Student' ? (program.trim() || 'Computer Science') : role,
      session: role === 'Student' ? (session.trim() || 'FA23') : undefined,
      semester: role === 'Student' ? semester : null,
      employee_no: role !== 'Student' ? (employeeNo.trim() || uid) : undefined,
      designation: role !== 'Student' ? designation : undefined,
      blood_group: bloodGroup !== 'Unknown' ? bloodGroup : 'O+',
      phone: phone || '0300-1234567',
      email: email || undefined,
      address: address || undefined,
      photo_url: photoUrl || undefined,
      joined_date: joinedDate,
      valid_until: validUntil || (role === 'Student' ? '2027-06-30' : 'PERMANENT'),
      borrow_limit: borrowLimit,
      status,
      notes: notes || undefined,
      student_id: uid,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
      is_active: true,
    };
  }, [
    borrowerToEdit,
    role,
    universityId,
    name,
    nameUrdu,
    fatherName,
    department,
    rollNumber,
    degreeLevel,
    studyMode,
    program,
    session,
    semester,
    employeeNo,
    designation,
    bloodGroup,
    phone,
    email,
    address,
    photoUrl,
    joinedDate,
    validUntil,
    borrowLimit,
    status,
    notes,
  ]);

  const previewStanding = useMemo(
    () => resolveMemberCardStanding(previewMember),
    [previewMember]
  );

  if (!isOpen || typeof document === 'undefined') return null;

  return createPortal(
    <>
      <div
        className="fixed inset-0 z-[9999] w-screen h-screen flex items-center justify-center p-3 sm:p-5 bg-slate-900/20 dark:bg-[#060410]/55 backdrop-blur-md ulm-glass-backdrop"
        onKeyDown={handleKeyDown}
        role="dialog"
        aria-modal="true"
        aria-labelledby="borrower-dialog-title"
      >
        {/* Unified 65% Frosted Crystal Modal Container */}
        <div
          className="ulm-glass-modal-65 w-full max-w-[1040px] max-h-[90vh] flex flex-col rounded-[26px] overflow-hidden transition-all text-slate-900 dark:text-slate-100"
        >
          {/* Header */}
          <div className="shrink-0 px-6 py-4 border-b border-slate-300/65 dark:border-white/10 flex items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-9 h-9 rounded-xl bg-violet-600/12 border border-violet-600/20 text-violet-800 dark:bg-amber-400/15 dark:border-amber-400/30 dark:text-amber-300 flex items-center justify-center shrink-0">
                <UserPlus className="w-4 h-4" strokeWidth={2} />
              </div>
              <div className="min-w-0">
                <h2 id="borrower-dialog-title" className="text-sm sm:text-base font-bold text-slate-900 dark:text-white font-cinzel leading-tight tracking-wide truncate">
                  {isEditMode ? 'Edit Library Borrower Profile' : 'Enroll Borrower (Add Person)'}
                </h2>
                <p className="text-[11px] text-slate-600 dark:text-slate-300 font-sans mt-0.5 truncate">
                  Institutional Registration · Smart CR80 Member Identification System
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              {/* Mobile Card Preview Toggle Button */}
              <Button
                type="button"
                variant="light-white"
                size="xs"
                onClick={() => setShowMobilePreview(!showMobilePreview)}
                className="lg:hidden"
              >
                <CreditCard className="w-3.5 h-3.5" strokeWidth={2} />
                <span>Card Preview</span>
                {showMobilePreview ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
              </Button>

              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                onClick={onClose}
                aria-label="Close dialog"
              >
                <X className="w-4 h-4" strokeWidth={2} />
              </Button>
            </div>
          </div>

          {/* Main 12-Column Content Area: Form (7 cols) + Live CR80 Preview (5 cols) */}
          <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-12 overflow-hidden">

            {/* LEFT FORM COLUMN (lg:col-span-7) */}
            <div
              ref={modalBodyRef}
              className="lg:col-span-7 overflow-y-auto p-5 sm:p-6 space-y-4 border-b lg:border-b-0 lg:border-r border-slate-200/80 dark:border-white/[0.10]"
            >

              {/* Form Error Banner */}
              {formError && (
                <div className="p-3 rounded-xl bg-rose-500/12 border border-rose-500/35 text-rose-700 dark:text-rose-200 text-xs flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0" />
                  <span>{formError}</span>
                </div>
              )}

              {/* Duplicate University ID Blocking Banner */}
              {duplicateError && (
                <div className="p-3.5 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-300 dark:border-rose-500/40 text-rose-800 dark:text-rose-200 text-xs flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2.5">
                    <AlertCircle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0" />
                    <div>
                      <span className="font-bold">{duplicateError.message}</span>
                      <p className="text-[11px] text-rose-700/80 dark:text-rose-300/80 mt-0.5">
                        University ID must be strictly unique in the institutional database.
                      </p>
                    </div>
                  </div>
                  {duplicateError.existingId && onOpenExisting && (
                    <button
                      type="button"
                      onClick={() => onOpenExisting(duplicateError.existingId!)}
                      className="px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-white font-bold text-xs flex items-center gap-1.5 shrink-0 cursor-pointer shadow-xs transition-colors"
                    >
                      <span>Open Record</span>
                      <ExternalLink className="w-3 h-3" />
                    </button>
                  )}
                </div>
              )}

              {/* Same Person Warning (Name + Phone) */}
              {samePersonWarning && (
                <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-500/10 border border-amber-300 dark:border-amber-500/35 text-amber-900 dark:text-amber-200 text-xs flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
                  <span>{samePersonWarning}</span>
                </div>
              )}

              {/* Collapsible Mobile Card Preview (Visible only on narrow screens when toggled) */}
              {showMobilePreview && (
                <div className="lg:hidden p-3.5 rounded-2xl bg-slate-100/80 dark:bg-white/[0.04] border border-amber-500/35 flex flex-col items-center gap-3">
                  <div className="flex items-center justify-between w-full">
                    <span className="text-[11px] font-mono text-amber-700 dark:text-[#FFD147] font-bold flex items-center gap-1.5">
                      <CreditCard className="w-3.5 h-3.5" /> Live Member Card
                    </span>
                    <div className="flex items-center gap-1 bg-white/80 dark:bg-[#110A20]/90 p-1 rounded-lg border border-slate-200 dark:border-white/[0.12] text-[11px]">
                      <button
                        type="button"
                        onClick={() => setPreviewSide('front')}
                        className={`px-2.5 py-0.5 rounded-md font-semibold cursor-pointer ${previewSide === 'front' ? 'bg-[#BC881B] text-[#1A1A1A]' : 'text-slate-600 dark:text-slate-400'}`}
                      >
                        Front
                      </button>
                      <button
                        type="button"
                        onClick={() => setPreviewSide('back')}
                        className={`px-2.5 py-0.5 rounded-md font-semibold cursor-pointer ${previewSide === 'back' ? 'bg-[#BC881B] text-[#1A1A1A]' : 'text-slate-600 dark:text-slate-400'}`}
                      >
                        Back
                      </button>
                    </div>
                  </div>
                  <div className="overflow-x-auto w-full flex justify-center py-1 ulm-preserve-dark rounded-xl">
                    <div key={previewSide} className="ulm-card-flip">
                      <MemberCard member={previewMember} side={previewSide} scale={0.82} />
                    </div>
                  </div>
                </div>
              )}

              {/* Top Segmented Selector: [Student | Faculty | Staff] */}
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-200 whitespace-nowrap truncate mb-1.5 font-['Plus_Jakarta_Sans']">
                  Institutional Role <span className="text-amber-600 dark:text-[#FFD147]">*</span>
                </label>
                <div className="grid grid-cols-3 gap-1.5 bg-slate-200/70 dark:bg-white/[0.04] p-1 rounded-xl border border-slate-300/80 dark:border-white/[0.12]">
                  {(['Student', 'Faculty', 'Staff'] as BorrowerRole[]).map((r) => (
                    <button
                      key={r}
                      type="button"
                      onClick={() => handleRoleChange(r)}
                      className={`h-9 px-3 rounded-lg text-xs font-bold transition-all cursor-pointer flex items-center justify-center gap-1.5 ${
                        role === r
                          ? 'bg-gradient-to-r from-[#BC881B] to-[#D4A02A] text-[#1A1A1A] shadow-sm border border-[#FFD147]/60'
                          : 'text-slate-600 dark:text-[#B3AABD] hover:text-slate-900 dark:hover:text-white hover:bg-white/70 dark:hover:bg-white/[0.06]'
                      }`}
                    >
                      <UserCheck className="w-3.5 h-3.5 shrink-0" />
                      <span>{r}</span>
                    </button>
                  ))}
                </div>
              </div>

              {/* 1. University ID (8 cols) & Blood Group (4 cols) */}
              <div className="grid grid-cols-1 sm:grid-cols-12 gap-3.5 items-end">
                <div className="sm:col-span-8">
                  <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-200 whitespace-nowrap truncate mb-1.5 font-['Plus_Jakarta_Sans']">
                    University ID (Unique Barcode ID) <span className="text-amber-600 dark:text-[#FFD147]">*</span>
                  </label>
                  <input
                    type="text"
                    name="ulm_member_uid_nofill"
                    autoComplete="off"
                    data-lpignore="true"
                    data-form-type="other"
                    spellCheck={false}
                    required
                    value={universityId}
                    onChange={(e) => handleUniversityIdChange(e.target.value)}
                    placeholder={`e.g. ${shortCode}-${defaultSession}-042`}
                    className="ulm-compact-control w-full h-10 px-3.5 rounded-xl bg-white dark:bg-[#110A20]/85 border border-slate-300/90 dark:border-white/[0.14] text-[12.5px] font-['JetBrains_Mono'] text-slate-900 dark:text-white placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:border-[#BC881B] focus:ring-2 focus:ring-[#BC881B]/20 transition-all"
                  />
                </div>

                <div className="sm:col-span-4">
                  <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-200 whitespace-nowrap truncate mb-1.5 font-['Plus_Jakarta_Sans']">
                    Blood Group
                  </label>
                  <CustomSelect
                    value={bloodGroup}
                    onChange={(val) => setBloodGroup(String(val))}
                    options={BLOOD_GROUPS.map((b) => ({ value: b, label: b }))}
                    compact
                  />
                </div>
              </div>
              {idPatternWarning && (
                <p className="text-[11px] text-amber-700 dark:text-amber-400 -mt-2 leading-tight font-sans">
                  {idPatternWarning}
                </p>
              )}

              {/* 2. Full Name & Optional Secondary RTL Script Name Row */}
              <div className={`grid grid-cols-1 ${showRtlField ? 'sm:grid-cols-2' : ''} gap-3.5 items-end`}>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-200 whitespace-nowrap truncate mb-1.5 font-['Plus_Jakarta_Sans']">
                    Full Name {showRtlField ? '(English)' : ''} <span className="text-amber-600 dark:text-[#FFD147]">*</span>
                  </label>
                  <input
                    type="text"
                    name="ulm_member_fullname_nofill"
                    autoComplete="off"
                    data-lpignore="true"
                    data-form-type="other"
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="e.g. Muhammad Bilal Ahmad"
                    className="ulm-compact-control w-full h-10 px-3.5 rounded-xl bg-white dark:bg-[#110A20]/85 border border-slate-300/90 dark:border-white/[0.14] text-[12.5px] text-slate-900 dark:text-white placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:border-[#BC881B] focus:ring-2 focus:ring-[#BC881B]/20 transition-all"
                  />
                </div>

                {showRtlField && (
                  <div>
                    <label className="block text-[11px] font-semibold text-amber-800 dark:text-[#FFD147] whitespace-nowrap truncate mb-1.5 font-['Plus_Jakarta_Sans']">
                      Name in {secondaryScriptLabel}
                    </label>
                    <input
                      type="text"
                      dir="rtl"
                      value={nameUrdu}
                      onChange={(e) => setNameUrdu(e.target.value)}
                      placeholder={secondaryScriptLabel === 'Urdu' ? 'محمد بلال احمد' : `${secondaryScriptLabel} script name...`}
                      className="ulm-compact-control w-full h-10 px-3.5 rounded-xl bg-white dark:bg-[#110A20]/85 border border-slate-300/90 dark:border-white/[0.14] text-sm text-amber-800 dark:text-[#FFD147] placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:border-[#BC881B] focus:ring-2 focus:ring-[#BC881B]/20 font-urdu transition-all"
                      style={{ fontFamily: 'var(--font-urdu)' }}
                    />
                  </div>
                )}
              </div>

              {/* 3. STUDENT ACADEMIC PROFILE (Only for students) */}
              {role === 'Student' && (
                <div className="rounded-[20px] p-4 bg-white/70 dark:bg-white/[0.03] border border-amber-400/35 space-y-3.5">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-mono uppercase tracking-[0.12em] text-amber-800 dark:text-[#FFD147] font-bold flex items-center gap-1.5">
                      <Sparkles className="w-3.5 h-3.5 shrink-0" /> Student Academic Profile
                    </span>
                  </div>

                  {/* Sub-Row A: Roll Number | Degree Level | Study Mode */}
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-200 whitespace-nowrap truncate mb-1.5 font-['Plus_Jakarta_Sans']">
                        Roll Number
                      </label>
                      <input
                        type="text"
                        value={rollNumber}
                        onChange={(e) => setRollNumber(e.target.value)}
                        placeholder="BSCS-23-42"
                        className="ulm-compact-control w-full h-10 px-3.5 rounded-xl bg-white dark:bg-[#110A20]/85 border border-slate-300/90 dark:border-white/[0.14] text-[12.5px] font-['JetBrains_Mono'] text-slate-900 dark:text-white placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:border-[#BC881B]"
                      />
                    </div>

                    <div>
                      <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-200 whitespace-nowrap truncate mb-1.5 font-['Plus_Jakarta_Sans']">
                        Degree Level
                      </label>
                      <CustomSelect
                        value={degreeLevel}
                        onChange={(val) => handleDegreeLevelChange(String(val))}
                        options={Array.from(new Set([...degreeLevelOptions, ...(degreeLevel ? [degreeLevel] : [])])).map((d) => ({ value: d, label: d }))}
                        allowAdd
                        onAddNew={(newDeg) => handleDegreeLevelChange(newDeg)}
                        addNewPlaceholder="Type custom degree..."
                        compact
                      />
                    </div>

                    <div>
                      <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-200 whitespace-nowrap truncate mb-1.5 font-['Plus_Jakarta_Sans']">
                        Study Mode
                      </label>
                      <CustomSelect
                        value={studyMode}
                        onChange={(val) => setStudyMode(String(val))}
                        options={STUDY_MODES}
                        compact
                      />
                    </div>
                  </div>

                  {/* Sub-Row B: Degree Program | Session | Semester (1-8) */}
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-200 whitespace-nowrap truncate mb-1.5 font-['Plus_Jakarta_Sans']">
                        Degree Program
                      </label>
                      <input
                        type="text"
                        value={program}
                        onChange={(e) => setProgram(e.target.value)}
                        placeholder={`e.g. ${defaultDept}`}
                        className="ulm-compact-control w-full h-10 px-3.5 rounded-xl bg-white dark:bg-[#110A20]/85 border border-slate-300/90 dark:border-white/[0.14] text-[12.5px] text-slate-900 dark:text-white placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:border-[#BC881B]"
                      />
                    </div>

                    <div>
                      <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-200 whitespace-nowrap truncate mb-1.5 font-['Plus_Jakarta_Sans']">
                        Session
                      </label>
                      <input
                        type="text"
                        list="universal-academic-sessions-list"
                        value={session}
                        onChange={(e) => handleSessionChange(e.target.value)}
                        placeholder={`e.g. ${sessionOptions.slice(-2).join(', ')}`}
                        className="ulm-compact-control w-full h-10 px-3.5 rounded-xl bg-white dark:bg-[#110A20]/85 border border-slate-300/90 dark:border-white/[0.14] text-[12.5px] font-['JetBrains_Mono'] text-slate-900 dark:text-white placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:border-[#BC881B]"
                      />
                      <datalist id="universal-academic-sessions-list">
                        {sessionOptions.map((s) => (
                          <option key={s} value={s} />
                        ))}
                      </datalist>
                    </div>

                    <div>
                      <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-200 whitespace-nowrap truncate mb-1.5 font-['Plus_Jakarta_Sans']">
                        Semester (1–8)
                      </label>
                      <CustomSelect
                        value={semester}
                        onChange={(val) => setSemester(Number(val))}
                        options={[1, 2, 3, 4, 5, 6, 7, 8].map((s) => ({ value: s, label: `Semester ${s}` }))}
                        compact
                      />
                    </div>
                  </div>

                  {/* Sub-Row C: Full-width Father Name */}
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-200 whitespace-nowrap truncate mb-1.5 font-['Plus_Jakarta_Sans']">
                      Father Name
                    </label>
                    <input
                      type="text"
                      value={fatherName}
                      onChange={(e) => setFatherName(e.target.value)}
                      placeholder="e.g. Gulzar Ahmad"
                      className="ulm-compact-control w-full h-10 px-3.5 rounded-xl bg-white dark:bg-[#110A20]/85 border border-slate-300/90 dark:border-white/[0.14] text-[12.5px] text-slate-900 dark:text-white placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:border-[#BC881B]"
                    />
                  </div>
                </div>
              )}

              {/* 4. FACULTY / STAFF PROFILE (Only for Faculty and Staff) */}
              {role !== 'Student' && (
                <div className="rounded-[20px] p-4 bg-white/70 dark:bg-white/[0.03] border border-sky-400/35 space-y-3.5">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-mono uppercase tracking-[0.12em] text-sky-700 dark:text-sky-300 font-bold">
                      {role} Institutional Appointment &amp; Employee Details
                    </span>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 items-end">
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-200 whitespace-nowrap truncate mb-1.5 font-['Plus_Jakarta_Sans']">
                        Designation Rank
                      </label>
                      <CustomSelect
                        value={designation}
                        onChange={(val) => setDesignation(val)}
                        options={FACULTY_STAFF_DESIGNATIONS.map((d) => ({ value: d, label: d }))}
                        compact
                      />
                    </div>

                    <div>
                      <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-200 whitespace-nowrap truncate mb-1.5 font-['Plus_Jakarta_Sans']">
                        Employee No / Staff ID
                      </label>
                      <input
                        type="text"
                        value={employeeNo}
                        onChange={(e) => setEmployeeNo(e.target.value)}
                        placeholder={`e.g. EMP-1042 or ${shortCode}-FAC-05`}
                        className="ulm-compact-control w-full h-10 px-3.5 rounded-xl bg-white dark:bg-[#110A20]/85 border border-slate-300/90 dark:border-white/[0.14] text-[12.5px] font-['JetBrains_Mono'] text-slate-900 dark:text-white placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:border-[#BC881B]"
                      />
                    </div>
                  </div>
                </div>
              )}

              {/* 5. Department Selection */}
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-200 whitespace-nowrap truncate mb-1.5 font-['Plus_Jakarta_Sans']">
                  Department <span className="text-amber-600 dark:text-[#FFD147]">*</span>
                </label>
                <CustomSelect
                  value={department}
                  onChange={(val) => setDepartment(val)}
                  options={Array.from(
                    new Set([...departmentOptions, ...(department ? [department] : []), ...(customDept ? [customDept] : [])])
                  ).map((d) => ({ value: d, label: d }))}
                  searchable
                  allowAdd
                  onAddNew={(newDept) => {
                    setCustomDept(newDept);
                    setDepartment(newDept);
                  }}
                  addNewPlaceholder="Type new department name..."
                  compact
                />
              </div>

              {/* 6. Phone & Email Row */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 items-end">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-200 whitespace-nowrap truncate mb-1.5 font-['Plus_Jakarta_Sans']">
                    Mobile Phone
                  </label>
                  <input
                    type="text"
                    name="member_contact_phone_nofill"
                    autoComplete="new-password"
                    data-lpignore="true"
                    data-form-type="other"
                    spellCheck={false}
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    placeholder="Phone number (Optional)"
                    className="ulm-compact-control w-full h-10 px-3.5 rounded-xl bg-white dark:bg-[#110A20]/85 border border-slate-300/90 dark:border-white/[0.14] text-[12.5px] font-['JetBrains_Mono'] text-slate-900 dark:text-white placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:border-[#BC881B]"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-200 whitespace-nowrap truncate mb-1.5 font-['Plus_Jakarta_Sans']">
                    University Email
                  </label>
                  <input
                    type="email"
                    name="member_university_email_nofill"
                    autoComplete="new-password"
                    data-lpignore="true"
                    data-form-type="other"
                    spellCheck={false}
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="member@university.edu (Optional)"
                    className="ulm-compact-control w-full h-10 px-3.5 rounded-xl bg-white dark:bg-[#110A20]/85 border border-slate-300/90 dark:border-white/[0.14] text-[12.5px] text-slate-900 dark:text-white placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:border-[#BC881B]"
                  />
                </div>
              </div>

              {/* 7. Address */}
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-200 whitespace-nowrap truncate mb-1.5 font-['Plus_Jakarta_Sans']">
                  Campus / Residential Address
                </label>
                <input
                  type="text"
                  value={address}
                  onChange={(e) => setAddress(e.target.value)}
                  placeholder="e.g. Campus Hostel / Residential Address"
                  className="ulm-compact-control w-full h-10 px-3.5 rounded-xl bg-white dark:bg-[#110A20]/85 border border-slate-300/90 dark:border-white/[0.14] text-[12.5px] text-slate-900 dark:text-white placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:border-[#BC881B]"
                />
              </div>

              {/* 8. Compact Frosted Crystal Passport Photo Dropzone */}
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  if (!isPhotoDragActive) setIsPhotoDragActive(true);
                }}
                onDragEnter={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  setIsPhotoDragActive(true);
                }}
                onDragLeave={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                    setIsPhotoDragActive(false);
                  }
                }}
                onDrop={handlePhotoDrop}
                className={`flex items-center justify-between gap-3.5 p-3 rounded-2xl border border-dashed transition-colors ${
                  isPhotoDragActive
                    ? 'bg-amber-500/12 border-[#C8963E] dark:border-[#FFD147]'
                    : 'bg-white/70 dark:bg-white/[0.03] border-slate-300 dark:border-white/[0.16]'
                }`}
              >
                {/* Dedicated hidden file input triggered directly via ref (zero nested label/button bugs) */}
                <input
                  ref={photoInputRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp,image/*"
                  onChange={handlePhotoFileSelected}
                  className="hidden"
                />

                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-12 h-[60px] rounded-xl overflow-hidden bg-slate-100 dark:bg-[#110A20] border border-amber-500/45 flex items-center justify-center shrink-0">
                    {photoUrl ? (
                      <img
                        src={photoUrl}
                        alt="Member portrait"
                        className="w-full h-full object-cover rounded-lg"
                      />
                    ) : (
                      <div className="text-[9px] font-mono text-slate-500 dark:text-slate-400 text-center p-1 leading-tight">
                        4:5 Photo
                      </div>
                    )}
                  </div>
                  <div className="min-w-0">
                    <span className="text-xs font-bold text-slate-800 dark:text-white block truncate">
                      Member Portrait Photo (4:5 · 300 × 375 px)
                    </span>
                    <p className="text-[11px] text-slate-500 dark:text-[#B3AABD] mt-0.5 truncate">
                      {isPhotoDragActive
                        ? 'Drop image here to open 4:5 portrait cropper'
                        : 'Click Upload or drop photo · 4:5 crop ready for CR80 Smart Card'}
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <Button
                    type="button"
                    variant="light-white"
                    size="sm"
                    onClick={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      photoInputRef.current?.click();
                    }}
                  >
                    <Upload className="w-3.5 h-3.5" strokeWidth={2} />
                    <span>{photoUrl ? 'Change' : 'Upload'}</span>
                  </Button>
                  {photoUrl && (
                    <Button
                      type="button"
                      variant="destructive-outline"
                      size="icon-sm"
                      onClick={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        setPhotoUrl('');
                      }}
                      title="Remove photo"
                      aria-label="Remove portrait photo"
                    >
                      <Trash2 className="w-3.5 h-3.5" strokeWidth={2} />
                    </Button>
                  )}
                </div>
              </div>

              {/* 9. Joined Date, Valid Until, Borrow Limit, Status */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 items-end">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-200 whitespace-nowrap truncate mb-1.5 font-['Plus_Jakarta_Sans']">
                    Joined Date
                  </label>
                  <input
                    type="date"
                    value={joinedDate}
                    onChange={(e) => setJoinedDate(e.target.value)}
                    className="ulm-compact-control w-full h-10 px-2.5 rounded-xl bg-white dark:bg-[#110A20]/85 border border-slate-300/90 dark:border-white/[0.14] text-[12px] text-slate-900 dark:text-white focus:outline-none focus:border-[#BC881B]"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-200 whitespace-nowrap truncate mb-1.5 font-['Plus_Jakarta_Sans']">
                    Valid Until
                  </label>
                  <input
                    type="date"
                    value={validUntil}
                    onChange={(e) => setValidUntil(e.target.value)}
                    className="ulm-compact-control w-full h-10 px-2.5 rounded-xl bg-white dark:bg-[#110A20]/85 border border-slate-300/90 dark:border-white/[0.14] text-[12px] text-slate-900 dark:text-white focus:outline-none focus:border-[#BC881B]"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-200 whitespace-nowrap truncate mb-1.5 font-['Plus_Jakarta_Sans']">
                    Max Books Limit
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={20}
                    value={borrowLimit}
                    onChange={(e) => setBorrowLimit(Number(e.target.value))}
                    className="ulm-compact-control w-full h-10 px-3 rounded-xl bg-white dark:bg-[#110A20]/85 border border-slate-300/90 dark:border-white/[0.14] text-[12.5px] font-['JetBrains_Mono'] text-slate-900 dark:text-white focus:outline-none focus:border-[#BC881B]"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-200 whitespace-nowrap truncate mb-1.5 font-['Plus_Jakarta_Sans']">
                    Status
                  </label>
                  <CustomSelect
                    value={status}
                    onChange={(val) => setStatus(val as BorrowerStatus)}
                    options={[
                      { value: 'active', label: 'Active' },
                      { value: 'suspended', label: 'Suspended' },
                      { value: 'left', label: 'Left' },
                    ]}
                    compact
                  />
                </div>
              </div>

              {/* 10. Notes */}
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-200 whitespace-nowrap truncate mb-1.5 font-['Plus_Jakarta_Sans']">
                  Institutional Notes
                </label>
                <textarea
                  rows={2}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="e.g. Verified by HOD, special library clearance, or remarks..."
                  className="ulm-compact-control w-full px-3.5 py-2.5 rounded-xl bg-white dark:bg-[#110A20]/85 border border-slate-300/90 dark:border-white/[0.14] text-[12.5px] text-slate-900 dark:text-white placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:border-[#BC881B]"
                />
              </div>
            </div>

            {/* RIGHT COLUMN: DEDICATED LIVE CR80 CARD PREVIEW (lg:col-span-5) */}
            <div className="hidden lg:flex lg:col-span-5 overflow-y-auto p-5 bg-slate-900/[0.025] dark:bg-white/[0.02] flex-col justify-between gap-4">
              <div className="w-full space-y-4">
                {/* Preview Header + Front/Back Switcher */}
                <div className="flex items-center justify-between gap-2 pb-3 border-b border-slate-200/80 dark:border-white/[0.10]">
                  <div className="flex items-center gap-2 min-w-0">
                    <div className="w-7 h-7 rounded-lg bg-amber-500/[0.14] border border-amber-500/30 flex items-center justify-center text-amber-700 dark:text-[#FFD147] shrink-0">
                      <CreditCard className="w-3.5 h-3.5" />
                    </div>
                    <div className="min-w-0">
                      <h4 className="text-xs font-bold uppercase tracking-wider text-slate-900 dark:text-white font-cinzel leading-none">
                        Live CR80 Preview
                      </h4>
                      <p className="text-[10.5px] text-slate-500 dark:text-[#B3AABD] mt-0.5 truncate">
                        Updates in real-time as you type
                      </p>
                    </div>
                  </div>

                  {/* Side Switcher */}
                  <div className="flex items-center gap-1 bg-slate-200/75 dark:bg-white/[0.05] p-1 rounded-xl border border-slate-300/80 dark:border-white/[0.12] text-xs shrink-0">
                    <button
                      type="button"
                      onClick={() => setPreviewSide('front')}
                      className={`px-2.5 py-1 rounded-lg font-semibold transition-all cursor-pointer ${
                        previewSide === 'front'
                          ? 'bg-[#BC881B] text-[#1A1A1A] shadow-xs'
                          : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                      }`}
                    >
                      Front
                    </button>
                    <button
                      type="button"
                      onClick={() => setPreviewSide('back')}
                      className={`px-2.5 py-1 rounded-lg font-semibold transition-all cursor-pointer ${
                        previewSide === 'back'
                          ? 'bg-[#BC881B] text-[#1A1A1A] shadow-xs'
                          : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                      }`}
                    >
                      Back
                    </button>
                  </div>
                </div>

                {/* Scaled CR80 Preview Wrapper — Fits cleanly inside lg:col-span-5 without clipping */}
                <div className="py-2 flex justify-center items-center ulm-preserve-dark rounded-2xl bg-slate-900/[0.04] dark:bg-black/25 border border-slate-200/70 dark:border-white/[0.08]">
                  <div className="transition-transform duration-200 hover:scale-[1.015]">
                    <div key={previewSide} className="ulm-card-flip">
                      <MemberCard member={previewMember} side={previewSide} scale={0.84} />
                    </div>
                  </div>
                </div>

                {/* Frosted Crystal CARD SPECIFICATIONS Sub-Card */}
                <div className="rounded-[18px] p-4 bg-white/75 dark:bg-white/[0.035] border border-slate-200/85 dark:border-white/[0.12] text-[11px] font-['JetBrains_Mono'] text-slate-700 dark:text-slate-300 space-y-2">
                  <div className="text-amber-800 dark:text-[#FFD147] font-bold uppercase text-[10.5px] tracking-wider pb-1.5 border-b border-slate-200/80 dark:border-white/[0.10] flex items-center justify-between">
                    <span>Card Specifications</span>
                    <span className="text-[10px] text-slate-500 dark:text-slate-400 font-normal">CR80 · ISO 7810</span>
                  </div>
                  <div className="flex justify-between gap-2">
                    <span className="text-slate-500 dark:text-slate-400">Card ID:</span>
                    <span className="text-amber-800 dark:text-[#FFD147] font-bold truncate">{previewMember.university_id}</span>
                  </div>
                  <div className="flex justify-between gap-2">
                    <span className="text-slate-500 dark:text-slate-400">Cardholder:</span>
                    <span className="text-slate-900 dark:text-white font-semibold truncate max-w-[200px]">{previewMember.name}</span>
                  </div>
                  {previewMember.name_urdu && (
                    <div className="flex justify-between gap-2">
                      <span className="text-slate-500 dark:text-slate-400">اردو نام:</span>
                      <span className="text-amber-800 dark:text-[#FFD147] font-urdu">{previewMember.name_urdu}</span>
                    </div>
                  )}
                  <div className="flex justify-between items-center gap-2">
                    <span className="text-slate-500 dark:text-slate-400">Card Standing:</span>
                    <span
                      className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[10px] font-extrabold uppercase tracking-wider"
                      style={{
                        backgroundColor: previewStanding.bgColor,
                        border: `1px solid ${previewStanding.borderColor}`,
                        color: previewStanding.textColor,
                      }}
                    >
                      <span
                        className="w-1.5 h-1.5 rounded-full shrink-0"
                        style={{ backgroundColor: previewStanding.dotColor }}
                      />
                      <span>{previewStanding.label}</span>
                    </span>
                  </div>
                  <div className="flex justify-between gap-2">
                    <span className="text-slate-500 dark:text-slate-400">Valid Until:</span>
                    <span
                      className="font-bold"
                      style={{
                        color:
                          previewStanding.state === 'EXPIRED' || previewStanding.state === 'SUSPENDED'
                            ? previewStanding.validTillColor
                            : undefined,
                      }}
                    >
                      {previewMember.valid_until || 'PERMANENT'}
                    </span>
                  </div>
                  <div className="flex justify-between gap-2">
                    <span className="text-slate-500 dark:text-slate-400">Circulation Limit:</span>
                    <span className="text-emerald-700 dark:text-emerald-400 font-bold">{previewMember.borrow_limit} Books</span>
                  </div>
                  <div className="pt-2 mt-1 border-t border-slate-200/75 dark:border-white/[0.08] text-[10.5px] text-slate-500 dark:text-[#B3AABD] text-center font-sans font-medium">
                    CR80 Dual-Sided Thermal PVC Print Ready
                  </div>
                </div>
              </div>
            </div>

          </div>

          {/* Footer Actions */}
          <div className="shrink-0 px-6 py-4 border-t border-slate-300/70 dark:border-white/12 flex flex-wrap items-center justify-between gap-3">
            <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
              {isEditMode ? 'Editing Borrower Profile' : 'Tip: Press [Enter] for rapid "Save & Next"'}
            </span>

            <div className="flex flex-wrap items-center gap-2.5">
              <Button
                type="button"
                variant="light-white"
                size="default"
                onClick={onClose}
              >
                Cancel
              </Button>

              {!isEditMode && (
                <Button
                  type="button"
                  variant="secondary"
                  size="default"
                  onClick={() => handleSave('saveAndNext')}
                  disabled={Boolean(duplicateError)}
                  title="Save this record and keep role, department and class context ready for the next person"
                >
                  <span>Save &amp; Next</span>
                  <ArrowRight className="w-3.5 h-3.5" strokeWidth={2} />
                </Button>
              )}

              {!isEditMode && onIssueCard && (
                <Button
                  type="button"
                  variant="secondary"
                  size="default"
                  onClick={() => handleSave('saveAndCard')}
                  disabled={Boolean(duplicateError)}
                  title="Enroll this person and immediately open CR80 Member ID Card Print Studio"
                >
                  <CreditCard className="w-3.5 h-3.5" strokeWidth={2} />
                  <span>Enroll &amp; ID Card</span>
                </Button>
              )}

              <Button
                type="button"
                variant="default"
                size="default"
                onClick={() => handleSave('save')}
                disabled={Boolean(duplicateError)}
              >
                {isEditMode ? 'Save Changes' : 'Save & Close'}
              </Button>
            </div>
          </div>

        </div>
      </div>

      {/* Photo Crop Modal (Drag-and-Zoom 4:5 Portrait Crop) */}
      <PhotoCropModal
        isOpen={isCropModalOpen}
        imageSrc={rawPhotoToCrop || ''}
        onCropComplete={(croppedData) => {
          setPhotoUrl(croppedData);
        }}
        onClose={() => {
          setIsCropModalOpen(false);
          setRawPhotoToCrop(null);
        }}
      />
    </>,
    document.body
  );
};

export default AddEditBorrowerModal;
