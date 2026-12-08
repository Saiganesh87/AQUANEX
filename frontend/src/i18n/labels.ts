export type LanguageCode = "English" | "Telugu" | "Hindi" | "Tamil" | "Bengali";

export type PageId =
  | "home"
  | "assistant"
  | "decision"
  | "map"
  | "weather"
  | "rainfall"
  | "marine"
  | "pfz"
  | "alerts"
  | "routes"
  | "research"
  | "datasets"
  | "trace"
  | "health";

export const PAGE_TITLES: Record<LanguageCode, Record<PageId, string>> = {
  English: {
    home: "Home Dashboard",
    assistant: "AI Marine Assistant",
    decision: "Fishing Decision Support",
    map: "Interactive Ocean Map",
    weather: "Weather Dashboard",
    rainfall: "Rainfall Dashboard",
    marine: "Marine Intelligence",
    pfz: "PFZ Explorer",
    alerts: "Cyclone & Alert Center",
    routes: "Intelligent Route Planner",
    research: "Research & Analytics",
    datasets: "Data Sources & Evidence",
    trace: "Agent Execution Trace",
    health: "System Health",
  },
  Telugu: {
    home: "హోమ్ డాష్‌బోర్డ్",
    assistant: "AI మెరైన్ అసిస్టెంట్",
    decision: "ఫిషింగ్ నిర్ణయ సహాయం",
    map: "సముద్ర మ్యాప్",
    weather: "వాతావరణ డాష్‌బోర్డ్",
    rainfall: "వర్షపాతం డాష్‌బోర్డ్",
    marine: "సముద్ర సమాచారం",
    pfz: "PFZ అన్వేషణ",
    alerts: "తుఫాను & హెచ్చరికలు",
    routes: "తెలివైన రూట్ ప్లానర్",
    research: "పరిశోధన & విశ్లేషణ",
    datasets: "డేటా వనరులు & ఆధారాలు",
    trace: "ఏజెంట్ ట్రేస్",
    health: "సిస్టమ్ ఆరోగ్యం",
  },
  Hindi: {
    home: "होम डैशबोर्ड",
    assistant: "AI समुद्री सहायक",
    decision: "मछली पकड़ने का निर्णय",
    map: "इंटरैक्टिव महासागर मानचित्र",
    weather: "मौसम डैशबोर्ड",
    rainfall: "वर्षा डैशबोर्ड",
    marine: "समुद्री बुद्धिमत्ता",
    pfz: "PFZ एक्सप्लोरर",
    alerts: "चक्रवात और चेतावनी केंद्र",
    routes: "रूट प्लानर",
    research: "अनुसंधान और विश्लेषण",
    datasets: "डेटा स्रोत और प्रमाण",
    trace: "एजेंट निष्पादन ट्रेस",
    health: "सिस्टम स्वास्थ्य",
  },
  Tamil: {
    home: "முகப்பு பலகை",
    assistant: "AI கடல் உதவியாளர்",
    decision: "மீன்பிடி முடிவு உதவி",
    map: "கடல் வரைபடம்",
    weather: "வானிலை பலகை",
    rainfall: "மழைப்பொழிவு பலகை",
    marine: "கடல் நுண்ணறிவு",
    pfz: "PFZ ஆய்வகம்",
    alerts: "புயல் & எச்சரிக்கை மையம்",
    routes: "பாதை திட்டமிடல்",
    research: "ஆராய்ச்சி & பகுப்பாய்வு",
    datasets: "தரவு ஆதாரங்கள்",
    trace: "ஏஜென்ட் செயல்பாடு",
    health: "கணினி நிலை",
  },
  Bengali: {
    home: "হোম ড্যাশবোর্ড",
    assistant: "AI সামুদ্রিক সহকারী",
    decision: "মাছ ধরার সিদ্ধান্ত",
    map: "সমুদ্র মানচিত্র",
    weather: "আবহাওয়া ড্যাশবোর্ড",
    rainfall: "বৃষ্টিপাত ড্যাশবোর্ড",
    marine: "সামুদ্রিক তথ্য",
    pfz: "PFZ এক্সপ্লোরার",
    alerts: "ঘূর্ণিঝড় ও সতর্কতা",
    routes: "রুট প্ল্যানার",
    research: "গবেষণা ও বিশ্লেষণ",
    datasets: "ডেটা উৎস ও প্রমাণ",
    trace: "এজেন্ট ট্রেস",
    health: "সিস্টেম স্বাস্থ্য",
  },
};

export const PERSONA_LABELS: Record<LanguageCode, Record<"fisherman" | "researcher" | "authority", string>> = {
  English: { fisherman: "Fisherman", researcher: "Researcher", authority: "Authority" },
  Telugu: { fisherman: "మత్స్యకారుడు", researcher: "పరిశోధకుడు", authority: "అధికారి" },
  Hindi: { fisherman: "मछुआरा", researcher: "शोधकर्ता", authority: "प्राधिकरण" },
  Tamil: { fisherman: "மீனவர்", researcher: "ஆய்வாளர்", authority: "அதிகாரி" },
  Bengali: { fisherman: "মৎস্যজীবী", researcher: "গবেষক", authority: "কর্তৃপক্ষ" },
};
