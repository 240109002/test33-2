// Initial SDU reference data, inserted once by migration 002 / 004.
// IMPORTANT: everything here is a starting point supplied by the project owner or an
// illustrative default. Nothing is verified against official SDU or Ministry sources.
// Administrators can edit, deactivate or extend all of it from admin.html without code changes.

const SDU = {
  fullName: "Suleyman Demirel University",
  shortName: "SDU",
  productName: "SDU Smart Enrollment",
  country: "Kazakhstan",
};

const FACULTIES = [
  {
    code: "BS",
    name: "Business School",
    description: "Bachelor's programs in economics, finance, accounting, management and digital marketing.",
    sort_order: 1,
  },
  {
    code: "ENS",
    name: "Engineering and Natural Sciences",
    description: "Computing, software, data, mathematics and natural science programs, including teacher-education tracks.",
    sort_order: 2,
  },
  {
    code: "EH",
    name: "Education and Humanities",
    description: "Pedagogy, psychology, languages, translation, philology and history programs.",
    sort_order: 3,
  },
  {
    code: "LSS",
    name: "Law and Social Sciences",
    description: "Law, international relations, psychology and journalism programs.",
    sort_order: 4,
  },
];

// UNT profile subjects (illustrative list; verify against the current UNT specification).
const SUBJECTS = [
  ["MATH", "Mathematics"],
  ["PHYS", "Physics"],
  ["CHEM", "Chemistry"],
  ["BIO", "Biology"],
  ["GEO", "Geography"],
  ["WHIST", "World History"],
  ["FL", "Foreign Language"],
  ["INF", "Informatics"],
  ["LAW", "Fundamentals of Law"],
  ["KZL", "Kazakh Language"],
  ["KZLIT", "Kazakh Literature"],
  ["RUL", "Russian Language"],
  ["RULIT", "Russian Literature"],
];

// Ordered pairs: profile subject 1 + profile subject 2. Illustrative, NOT a verified exhaustive list.
const COMBINATIONS = [
  ["MATH", "PHYS"],
  ["MATH", "INF"],
  ["MATH", "GEO"],
  ["BIO", "CHEM"],
  ["CHEM", "BIO"],
  ["BIO", "GEO"],
  ["GEO", "FL"],
  ["WHIST", "GEO"],
  ["WHIST", "FL"],
  ["WHIST", "LAW"],
  ["KZL", "KZLIT"],
  ["RUL", "RULIT"],
];

const C = (a, b) => `${a}+${b}`;
const IT = [C("MATH", "INF"), C("MATH", "PHYS")];
const LANG = [C("WHIST", "FL"), C("GEO", "FL")];

// Program catalog provided by the project owner. Faculty mapping is "proposed" and must be verified.
// min = placeholder minimum total UNT score for the demo admission rules (NOT official).
const PROGRAMS = [
  // Engineering and Natural Sciences
  { code: "6B06101", name: "Information Systems", faculty: "ENS", combos: IT, min: 50 },
  { code: "6B06102", name: "Computer Science", faculty: "ENS", combos: IT, min: 50 },
  { code: "6B06103", name: "Mathematical & Computer Modelling", faculty: "ENS", combos: IT, min: 50 },
  { code: "6B06104", name: "Multimedia Science", faculty: "ENS", combos: IT, min: 50 },
  { code: "6B01504", name: "Informatics (Pedagogy)", faculty: "ENS", combos: [C("MATH", "INF")], min: 75 },
  { code: "6B06105", name: "Software Engineering", faculty: "ENS", combos: IT, min: 50 },
  { code: "6B06107", name: "Business Information Systems", faculty: "ENS", combos: IT, min: 50 },
  { code: "6B05401", name: "Mathematics (Scientific)", faculty: "ENS", combos: [C("MATH", "PHYS"), C("MATH", "INF")], min: 50 },
  {
    code: "6B0150",
    name: "Physics",
    faculty: "ENS",
    combos: [C("MATH", "PHYS")],
    min: 75,
    note: "Program code '6B0150' was supplied with 6 characters (other codes have 7). Verify the official code.",
  },
  { code: "6B01501", name: "Mathematics (Pedagogy)", faculty: "ENS", combos: [C("MATH", "PHYS")], min: 75 },
  { code: "6B05402", name: "Statistics and Data Science", faculty: "ENS", combos: [C("MATH", "INF"), C("MATH", "PHYS")], min: 50 },
  { code: "6B01506", name: "Chemistry", faculty: "ENS", combos: [C("CHEM", "BIO"), C("BIO", "CHEM")], min: 75 },
  { code: "6B01505", name: "Biology", faculty: "ENS", combos: [C("BIO", "CHEM"), C("BIO", "GEO")], min: 75 },
  // Education and Humanities
  { code: "6B01101", name: "Pedagogy – Psychology", faculty: "EH", combos: [C("BIO", "GEO")], min: 75 },
  { code: "6B01301", name: "Pedagogy & Methods of Primary Education", faculty: "EH", combos: [C("MATH", "GEO")], min: 75 },
  { code: "6B01802", name: "Social Pedagogy", faculty: "EH", combos: [C("BIO", "GEO")], min: 75 },
  { code: "6B01701", name: "Kazakh Language & Literature", faculty: "EH", combos: [C("KZL", "KZLIT")], min: 75 },
  { code: "6B01702", name: "Two Foreign Languages", faculty: "EH", combos: LANG, min: 75 },
  { code: "6B01703", name: "Foreign Language: Two Foreign Languages (Double Degree)", faculty: "EH", combos: LANG, min: 75 },
  { code: "6B02302", name: "Translation Studies", faculty: "EH", combos: LANG, min: 50 },
  { code: "6B02304", name: "Applied Philology", faculty: "EH", combos: [...LANG, C("KZL", "KZLIT"), C("RUL", "RULIT")], min: 50 },
  { code: "6B01707", name: "Russian Language and Literature", faculty: "EH", combos: [C("RUL", "RULIT")], min: 75 },
  { code: "6B01601", name: "History", faculty: "EH", combos: [C("WHIST", "GEO")], min: 75 },
  // Law and Social Sciences
  { code: "6B04201", name: "Applied Law (Law)", faculty: "LSS", combos: [C("WHIST", "LAW")], min: 75 },
  { code: "6B04202", name: "International Law", faculty: "LSS", combos: [C("WHIST", "LAW"), C("WHIST", "FL")], min: 75 },
  { code: "6B04203", name: "Law of Public Administration", faculty: "LSS", combos: [C("WHIST", "LAW")], min: 75 },
  { code: "6B03103", name: "Applied Psychology", faculty: "LSS", combos: [C("BIO", "GEO")], min: 50 },
  { code: "6B03101", name: "International Relations", faculty: "LSS", combos: LANG, min: 50 },
  {
    code: "6B03205",
    name: "Multimedia and AI Journalism",
    faculty: "LSS",
    combos: [C("WHIST", "FL"), C("KZL", "KZLIT"), C("RUL", "RULIT")],
    min: 50,
    note: "Journalism programs may require a creative exam. Verify the official admission requirements.",
  },
  // Business School
  { code: "6B04104", name: "Finance", faculty: "BS", combos: [C("MATH", "GEO")], min: 50 },
  { code: "6B04103", name: "Accounting & Audit", faculty: "BS", combos: [C("MATH", "GEO")], min: 50 },
  { code: "6B04101", name: "Economics", faculty: "BS", combos: [C("MATH", "GEO")], min: 50 },
  { code: "6B04105", name: "Digital Marketing", faculty: "BS", combos: [C("MATH", "GEO")], min: 50 },
  { code: "6B04102", name: "Management", faculty: "BS", combos: [C("MATH", "GEO")], min: 50 },
];

// Default document checklist. "match" maps legacy free-text doc_type values onto a requirement.
const DOCUMENT_REQUIREMENTS = [
  {
    code: "identity",
    name: "Identity document",
    description: "ID card or passport of the applicant (both sides of the ID card).",
    is_required: 1,
    sort_order: 1,
    match: /\b(id card|identity|passport|удостоверение)\b/i,
  },
  {
    code: "unt_certificate",
    name: "UNT certificate",
    description: "UNT (ЕНТ) certificate or the official printout of your UNT results.",
    is_required: 1,
    sort_order: 2,
    match: /\b(unt|ent|ент)\b/i,
  },
  {
    code: "school_certificate",
    name: "School completion certificate",
    description: "Certificate of general secondary education (attestat) or college diploma with its supplement.",
    is_required: 1,
    sort_order: 3,
    match: /\b(school|attestat|diploma|аттестат)\b/i,
  },
  {
    code: "photo",
    name: "Photograph (3x4)",
    description: "A recent 3x4 cm colour photograph on a plain background.",
    is_required: 1,
    sort_order: 4,
    match: /\bphoto/i,
  },
  {
    code: "medical",
    name: "Medical certificate",
    description: "Medical certificate (form 075/u or 086/u). Verify which form is currently required.",
    is_required: 1,
    sort_order: 5,
    match: /\b(medical|086|075)/i,
  },
  {
    code: "other",
    name: "Other supporting document",
    description: "Any additional document requested by the admissions office (optional).",
    is_required: 0,
    sort_order: 99,
    match: null,
  },
];

const FAQ = [
  {
    category: "Documents",
    question: "Which file formats can I upload?",
    answer: "PDF, JPG, JPEG and PNG files up to the size limit shown on the Documents page (10 MB by default).",
  },
  {
    category: "Documents",
    question: "What happens if a document needs correction?",
    answer: "The admissions officer writes a comment explaining what to fix. You will get a notification, and the Documents page shows the comment with a Replace file button.",
  },
  {
    category: "UNT",
    question: "Does a high UNT score guarantee a grant?",
    answer: "No. The platform only gives a preliminary assessment based on the rules configured by the admissions office. Grants are awarded through the official competition, quotas and results, and are confirmed only by the official decision.",
  },
  {
    category: "UNT",
    question: "Why can't I see some programs?",
    answer: "Programs are filtered by your UNT profile-subject combination and the configured minimum score. Programs that do not match are shown with an explanation of why they are unavailable.",
  },
  {
    category: "Application",
    question: "Can I change my program after choosing it?",
    answer: "Yes, until you submit your application for review. After submission the application is locked unless an officer returns it for correction.",
  },
];


// Round 14: how this platform works (accounts, notifications, document checks). Not SDU admission rules.
const PLATFORM_FAQ = [
  {
    category: "Documents",
    question: "How does the automatic document check work?",
    answer:
      "Right after you upload a file the platform checks that it opens, is not cut off, is not password-protected, is large enough to read and is not a file you already uploaded for another document. If the AI check is turned on, an AI model also looks at the file to see that it is the document you chose and that the name on it matches your profile. A clear match can be approved automatically; anything unclear goes to the admissions office. An officer can change any automatic decision.",
  },
  {
    category: "Documents",
    question: "The automatic check says my file is wrong, but it is the right document. What do I do?",
    answer:
      "Check that the photo or scan is sharp, not cropped and shows the whole document. If it is the right document, press Upload anyway: the file is saved with the warning and an admissions officer checks it and decides.",
  },
  {
    category: "Documents",
    question: "What do the document statuses mean?",
    answer:
      "Missing: nothing uploaded yet. Under review: the admissions office has not decided yet. Approved: the document is accepted. Needs correction: read the comment and upload a new file with Replace file. Rejected: the file cannot be accepted; the comment says why.",
  },
  {
    category: "Documents",
    question: "Why was my photo or scan not accepted right away?",
    answer:
      "The file is checked before it is saved. Common reasons: the picture is too small to read, the file is damaged or cut off, the PDF has a password, or it is the same file you uploaded for another document or the one that was sent back for correction. The message under the document says which one it was.",
  },
  {
    category: "Notifications",
    question: "Will I get emails about deadlines and my documents?",
    answer:
      "Yes, if the platform's email is set up. You get an email when a document is approved or needs correction, when your application status changes, for announcements from the admissions office, and before each deadline (a few days before, one day before and on the day). Every notification is also shown on the Notifications page.",
  },
  {
    category: "Notifications",
    question: "How do I turn email notifications on or off?",
    answer:
      "Open Notifications in your dashboard and press Email notifications. Turn each type on or off: deadline reminders, document checks, application status and announcements. Notifications inside the platform keep arriving either way.",
  },
  {
    category: "Account",
    question: "I forgot my password. How do I get into my account?",
    answer: "On the login page press Forgot password? and enter your email. You get a link to set a new password.",
  },
  {
    category: "Account",
    question: "How do I change the email address of my account?",
    answer: "Open your account page and choose Change email. Enter the new address and confirm it with the code sent to that address.",
  },
  {
    category: "Account",
    question: "How can I see where my account is signed in?",
    answer: "Your account page lists the devices where you are signed in. You can sign out a device you do not recognise, and then change your password.",
  },
  {
    category: "Deadlines",
    question: "Where can I see my deadlines?",
    answer:
      "Open Deadlines in your dashboard. It shows each date set by the admissions office and how many days are left. Add all to my calendar saves them to your phone or computer calendar.",
  },
];

// Round 15: more answers about using the platform. They describe what the platform does, not SDU rules.
const MORE_FAQ = [
  {
    category: "Application",
    question: "How do I apply through the platform?",
    answer:
      "Follow the steps in the progress bar at the top of your dashboard: register, upload your documents, enter your UNT results, choose a faculty and program, look at your eligibility check, then submit your application and track it. Each step shows what is still missing.",
  },
  {
    category: "Application",
    question: "When can I submit my application?",
    answer:
      "When all required documents are uploaded and none needs correction, your UNT results and profile subjects are entered, a program is chosen and available under the configured rules, and applications are open. Until then the Faculty & program page shows what is still missing (\"Submit · steps left\").",
  },
  {
    category: "Application",
    question: "What do the application statuses mean?",
    answer:
      "Draft and Documents pending: you are still filling in your application. Documents under review: the admissions office is checking your files. Program selected: you can submit. Under review: the admissions office is checking your submitted application. Correction required: the office sent it back; fix what the comment says and submit again. Accepted or Rejected: the admission decision has been made. Enrollment completed: you are enrolled.",
  },
  {
    category: "Application",
    question: "What happens if I change my UNT results or program after submitting?",
    answer:
      "Your application is taken back from review so the new information can be checked. You get a notification, and you submit it again on the Faculty & program page when you are ready. After a final decision the application can no longer be changed.",
  },
  {
    category: "UNT",
    question: "How do I enter my UNT results?",
    answer:
      "Open UNT results, enter your total score as a whole number from 0 to 140 and choose your two profile subjects. The pair must be one of the accepted subject combinations. If you also enter the score of each subject, they must add up to the total. The admissions office then checks your results.",
  },
  {
    category: "UNT",
    question: "What if the admissions office asks me to check my UNT results?",
    answer:
      "You get a notification with the officer's comment. Open UNT results, correct what the comment asks for and save. Your results are then checked again.",
  },
  {
    category: "Programs",
    question: "How do I choose a faculty and program?",
    answer:
      "Open Faculty & program, choose a faculty and then one of its programs. Programs that do not accept your profile subjects are shown with the reason. You can change your choice until you submit your application.",
  },
  {
    category: "Programs",
    question: "Is the eligibility check an official admission decision?",
    answer:
      "No. It is a preliminary check based on your UNT results and the rules entered by the admissions office. Only the official decision of the admissions office counts.",
  },
  {
    category: "Documents",
    question: "Which documents do I need to upload?",
    answer:
      "The Documents page lists every document the admissions office asks for, with a short description of each, and marks which are required. You can upload PDF, JPG or PNG files.",
  },
  {
    category: "Documents",
    question: "Who can see the documents I upload?",
    answer:
      "Only you and the admissions staff. Files are stored privately and are never published on the website.",
  },
  {
    category: "Notifications",
    question: "I do not receive the emails. What should I check?",
    answer:
      "Check your spam or junk folder, check that the email address on your account page is correct, and make sure the email type is turned on under Notifications → Email notifications. A notification that was emailed has a small \"Emailed\" tag on the Notifications page.",
  },
  {
    category: "Account",
    question: "How do I change my password or profile photo?",
    answer:
      "Open Profile from the menu under your name at the top of the page. There you can change your password, upload or remove your profile photo and change your email address.",
  },
  {
    category: "Account",
    question: "Can I switch to dark mode?",
    answer: "Yes. Press the moon button at the top of any page to switch to the dark theme, and the sun button to switch back. Your choice is remembered on your account.",
  },
  {
    category: "Deadlines",
    question: "Are the dates on the Deadlines page final?",
    answer:
      "Each date shows its status: Confirmed, Estimated, Awaiting confirmation or Unverified. Only confirmed dates are final; check the others with the admissions office.",
  },
  {
    category: "Deadlines",
    question: "Can I mark a deadline as done?",
    answer: "Yes. Press Mark as done next to a task on the Deadlines page. You will not get more reminders about it.",
  },
  {
    category: "Dormitory",
    question: "How do I apply for a dormitory place?",
    answer:
      "Applying is optional. After you choose your program, open Dormitory and send a request when the admissions office has opened dormitory applications. A request does not guarantee a place; you get a notification when it is decided, and you can cancel it on the same page.",
  },
];

// Round 15 text of the answer above as it was first added by migration 017 (replaced by migration 018 if unedited).
const OLD_STATUS_ANSWER = "Draft and Documents pending: you are still filling in your application. Documents under review: the admissions office is checking your files. Correction required: something needs to be fixed. Program selected: you can submit. Eligibility review and Awaiting final decision: the admissions office is reviewing your submitted application. Accepted, Rejected or Enrollment completed: the decision has been made.";

module.exports = { OLD_STATUS_ANSWER, SDU, FACULTIES, SUBJECTS, COMBINATIONS, PROGRAMS, DOCUMENT_REQUIREMENTS, FAQ, PLATFORM_FAQ, MORE_FAQ };
