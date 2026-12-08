export type WebPlayerLocale =
  | 'it'
  | 'en'
  | 'es'
  | 'fr'
  | 'de'
  | 'pt-PT'
  | 'pt-BR'
  | 'pl'
  | 'ru'
  | 'zh'
  | 'hi'
  | 'ja'
  | 'ar'
  | 'he';

export interface WebPlayerLocaleMeta {
  code: WebPlayerLocale;
  nativeLabel: string;
  rtl: boolean;
}

export const WEB_PLAYER_LOCALES: WebPlayerLocaleMeta[] = [
  { code: 'it', nativeLabel: 'Italiano', rtl: false },
  { code: 'en', nativeLabel: 'English', rtl: false },
  { code: 'es', nativeLabel: 'Español', rtl: false },
  { code: 'fr', nativeLabel: 'Français', rtl: false },
  { code: 'de', nativeLabel: 'Deutsch', rtl: false },
  { code: 'pt-PT', nativeLabel: 'Português (PT)', rtl: false },
  { code: 'pt-BR', nativeLabel: 'Português (BR)', rtl: false },
  { code: 'pl', nativeLabel: 'Polski', rtl: false },
  { code: 'ru', nativeLabel: 'Русский', rtl: false },
  { code: 'zh', nativeLabel: '中文', rtl: false },
  { code: 'hi', nativeLabel: 'हिन्दी', rtl: false },
  { code: 'ja', nativeLabel: '日本語', rtl: false },
  { code: 'ar', nativeLabel: 'العربية', rtl: true },
  { code: 'he', nativeLabel: 'עברית', rtl: true },
];

export interface WebPlayerStrings {
  title: string;
  languageLabel: string;
  serverUrlLabel: string;
  serverUrlAria: string;
  serverIdLabel: string;
  serverIdPlaceholder: string;
  serverIdRequiredError: string;
  codeLabel: string;
  codePlaceholder: string;
  codeAria: string;
  pairButton: string;
  demoButton: string;
  audioGestureButton: string;
  sasPrefix: string;
}

export const WEB_PLAYER_STRINGS: Record<WebPlayerLocale, WebPlayerStrings> = {
  en: {
    title: 'WhySignage Web Player',
    languageLabel: 'Language',
    serverUrlLabel: 'WhySignage Core URL',
    serverUrlAria: 'Server URL',
    serverIdLabel: 'Server ID (required)',
    serverIdPlaceholder: 'From Console / Server Info',
    serverIdRequiredError: 'Please enter the Server ID shown in Console.',
    codeLabel: 'Confirmation Code',
    codePlaceholder: 'Pairing Code (e.g. ABCD-1234)',
    codeAria: 'Confirmation Code',
    pairButton: 'Pair Display (PQC Hybrid v2)',
    demoButton: 'Offline Showcase Demo',
    audioGestureButton: 'Enable Background Audio',
    sasPrefix: 'SAS',
  },
  it: {
    title: 'WhySignage Web Player',
    languageLabel: 'Lingua',
    serverUrlLabel: 'URL Server WhySignage Core',
    serverUrlAria: 'URL del Server',
    serverIdLabel: 'ID Server (obbligatorio)',
    serverIdPlaceholder: 'Da Console / Info Server',
    serverIdRequiredError: 'Inserisci l’ID Server mostrato nella Console.',
    codeLabel: 'Codice di Conferma',
    codePlaceholder: 'Codice Pairing (es. ABCD-1234)',
    codeAria: 'Codice di Conferma',
    pairButton: 'Abbina Schermo (PQC Hybrid v2)',
    demoButton: 'Demo Offline',
    audioGestureButton: 'Attiva Audio di Sottofondo',
    sasPrefix: 'SAS',
  },
  es: {
    title: 'WhySignage Web Player',
    languageLabel: 'Idioma',
    serverUrlLabel: 'URL de WhySignage Core',
    serverUrlAria: 'URL del Servidor',
    serverIdLabel: 'ID del Servidor (obligatorio)',
    serverIdPlaceholder: 'Desde la Consola',
    serverIdRequiredError: 'Introduce el ID del Servidor mostrado en la Consola.',
    codeLabel: 'Código de Confirmación',
    codePlaceholder: 'Código de vinculación (ej. ABCD-1234)',
    codeAria: 'Código de Confirmación',
    pairButton: 'Vincular Pantalla (PQC Hybrid v2)',
    demoButton: 'Demo Offline',
    audioGestureButton: 'Activar Audio de Fondo',
    sasPrefix: 'SAS',
  },
  fr: {
    title: 'WhySignage Web Player',
    languageLabel: 'Langue',
    serverUrlLabel: 'URL WhySignage Core',
    serverUrlAria: 'URL du Serveur',
    serverIdLabel: 'ID Serveur (obligatoire)',
    serverIdPlaceholder: 'Depuis la Console',
    serverIdRequiredError: 'Veuillez saisir l’ID Serveur affiché dans la Console.',
    codeLabel: 'Code de Confirmation',
    codePlaceholder: 'Code d’association (ex. ABCD-1234)',
    codeAria: 'Code de Confirmation',
    pairButton: 'Associer l’Écran (PQC Hybrid v2)',
    demoButton: 'Démo Hors Ligne',
    audioGestureButton: 'Activer l’Audio en Arrière-Plan',
    sasPrefix: 'SAS',
  },
  de: {
    title: 'WhySignage Web Player',
    languageLabel: 'Sprache',
    serverUrlLabel: 'WhySignage Core-URL',
    serverUrlAria: 'Server-URL',
    serverIdLabel: 'Server-ID (erforderlich)',
    serverIdPlaceholder: 'Aus der Konsole',
    serverIdRequiredError: 'Bitte die in der Konsole angezeigte Server-ID eingeben.',
    codeLabel: 'Bestätigungscode',
    codePlaceholder: 'Kopplungscode (z. B. ABCD-1234)',
    codeAria: 'Bestätigungscode',
    pairButton: 'Display Koppeln (PQC Hybrid v2)',
    demoButton: 'Offline-Demo',
    audioGestureButton: 'Hintergrundaudio Aktivieren',
    sasPrefix: 'SAS',
  },
  'pt-PT': {
    title: 'WhySignage Web Player',
    languageLabel: 'Idioma',
    serverUrlLabel: 'URL do WhySignage Core',
    serverUrlAria: 'URL do Servidor',
    serverIdLabel: 'ID do Servidor (obrigatório)',
    serverIdPlaceholder: 'Na Consola',
    serverIdRequiredError: 'Introduza o ID do Servidor apresentado na Consola.',
    codeLabel: 'Código de Confirmação',
    codePlaceholder: 'Código de Emparelhamento (ex. ABCD-1234)',
    codeAria: 'Código de Confirmação',
    pairButton: 'Emparelhar Ecrã (PQC Hybrid v2)',
    demoButton: 'Demo Offline',
    audioGestureButton: 'Ativar Áudio de Fundo',
    sasPrefix: 'SAS',
  },
  'pt-BR': {
    title: 'WhySignage Web Player',
    languageLabel: 'Idioma',
    serverUrlLabel: 'URL do WhySignage Core',
    serverUrlAria: 'URL do Servidor',
    serverIdLabel: 'ID do Servidor (obrigatório)',
    serverIdPlaceholder: 'No Console',
    serverIdRequiredError: 'Informe o ID do Servidor exibido no Console.',
    codeLabel: 'Código de Confirmação',
    codePlaceholder: 'Código de Pareamento (ex. ABCD-1234)',
    codeAria: 'Código de Confirmação',
    pairButton: 'Parear Tela (PQC Hybrid v2)',
    demoButton: 'Demo Offline',
    audioGestureButton: 'Ativar Áudio de Fundo',
    sasPrefix: 'SAS',
  },
  pl: {
    title: 'WhySignage Web Player',
    languageLabel: 'Język',
    serverUrlLabel: 'Adres URL WhySignage Core',
    serverUrlAria: 'Adres URL Serwera',
    serverIdLabel: 'ID Serwera (wymagane)',
    serverIdPlaceholder: 'Z Konsoli',
    serverIdRequiredError: 'Wpisz ID Serwera widoczne w Konsoli.',
    codeLabel: 'Kod Potwierdzenia',
    codePlaceholder: 'Kod parowania (np. ABCD-1234)',
    codeAria: 'Kod Potwierdzenia',
    pairButton: 'Sparuj Ekran (PQC Hybrid v2)',
    demoButton: 'Demo Offline',
    audioGestureButton: 'Włącz Dźwięk w Tle',
    sasPrefix: 'SAS',
  },
  ru: {
    title: 'WhySignage Web Player',
    languageLabel: 'Язык',
    serverUrlLabel: 'URL сервера WhySignage Core',
    serverUrlAria: 'URL сервера',
    serverIdLabel: 'ID сервера (обязательно)',
    serverIdPlaceholder: 'Из Консоли',
    serverIdRequiredError: 'Введите ID сервера, указанный в Консоли.',
    codeLabel: 'Код подтверждения',
    codePlaceholder: 'Код привязки (напр. ABCD-1234)',
    codeAria: 'Код подтверждения',
    pairButton: 'Привязать экран (PQC Hybrid v2)',
    demoButton: 'Офлайн-демо',
    audioGestureButton: 'Включить фоновый звук',
    sasPrefix: 'SAS',
  },
  zh: {
    title: 'WhySignage 网页播放器',
    languageLabel: '语言',
    serverUrlLabel: 'WhySignage Core 地址',
    serverUrlAria: '服务器 URL',
    serverIdLabel: '服务器 ID（必填）',
    serverIdPlaceholder: '来自控制台',
    serverIdRequiredError: '请输入控制台中显示的服务器 ID。',
    codeLabel: '配对确认码',
    codePlaceholder: '配对码（例：ABCD-1234）',
    codeAria: '配对确认码',
    pairButton: '配对屏幕 (PQC Hybrid v2)',
    demoButton: '离线演示',
    audioGestureButton: '启用背景音频',
    sasPrefix: 'SAS',
  },
  hi: {
    title: 'WhySignage वेब प्लेयर',
    languageLabel: 'भाषा',
    serverUrlLabel: 'WhySignage Core URL',
    serverUrlAria: 'सर्वर URL',
    serverIdLabel: 'सर्वर ID (अनिवार्य)',
    serverIdPlaceholder: 'कंसोल से',
    serverIdRequiredError: 'कृपया कंसोल में दिखाया गया सर्वर ID दर्ज करें।',
    codeLabel: 'पुष्टिकरण कोड',
    codePlaceholder: 'पेयरिंग कोड (उदा. ABCD-1234)',
    codeAria: 'पुष्टिकरण कोड',
    pairButton: 'स्क्रीन पेयर करें (PQC Hybrid v2)',
    demoButton: 'ऑफ़लाइन डेमो',
    audioGestureButton: 'पृष्ठभूमि ऑडियो चालू करें',
    sasPrefix: 'SAS',
  },
  ja: {
    title: 'WhySignage Web プレーヤー',
    languageLabel: '言語',
    serverUrlLabel: 'WhySignage Core サーバー URL',
    serverUrlAria: 'サーバー URL',
    serverIdLabel: 'サーバー ID（必須）',
    serverIdPlaceholder: 'コンソールで確認',
    serverIdRequiredError: 'コンソールに表示されているサーバー ID を入力してください。',
    codeLabel: '確認コード',
    codePlaceholder: 'ペアリングコード（例: ABCD-1234）',
    codeAria: '確認コード',
    pairButton: 'ディスプレイをペアリング (PQC Hybrid v2)',
    demoButton: 'オフラインデモ',
    audioGestureButton: 'BGM オーディオを有効化',
    sasPrefix: 'SAS',
  },
  ar: {
    title: 'مشغل الويب WhySignage',
    languageLabel: 'اللغة',
    serverUrlLabel: 'رابط خادم WhySignage Core',
    serverUrlAria: 'رابط الخادم',
    serverIdLabel: 'معرّف الخادم (إلزامي)',
    serverIdPlaceholder: 'من لوحة التحكم',
    serverIdRequiredError: 'يرجى إدخال معرّف الخادم الظاهر في لوحة التحكم.',
    codeLabel: 'رمز التأكيد',
    codePlaceholder: 'رمز الاقتران (مثال ABCD-1234)',
    codeAria: 'رمز التأكيد',
    pairButton: 'اقتران الشاشة (PQC Hybrid v2)',
    demoButton: 'عرض بدون إنترنت',
    audioGestureButton: 'تفعيل الصوت الخلفي',
    sasPrefix: 'SAS',
  },
  he: {
    title: 'נגן רשת WhySignage',
    languageLabel: 'שפה',
    serverUrlLabel: 'כתובת שרת WhySignage Core',
    serverUrlAria: 'כתובת שרת',
    serverIdLabel: 'מזהה שרת (חובה)',
    serverIdPlaceholder: 'מהקונסולה',
    serverIdRequiredError: 'נא להזין את מזהה השרת המופיע בקונסולה.',
    codeLabel: 'קוד אימות',
    codePlaceholder: 'קוד צימוד (למשל ABCD-1234)',
    codeAria: 'קוד אימות',
    pairButton: 'צמד מסך (PQC Hybrid v2)',
    demoButton: 'הדגמה לא מקוונת',
    audioGestureButton: 'הפעל שמע רקע',
    sasPrefix: 'SAS',
  },
};

const STORAGE_KEY = 'whysignage_locale';

/**
 * Normalizes BCP-47 tags (e.g. "ja-JP", "pt_BR", "zh-Hans") to a supported WebPlayerLocale.
 */
export function normalizeWebPlayerLocale(raw?: string | null): WebPlayerLocale {
  if (!raw) return 'en';
  const clean = raw.trim().replace(/_/g, '-').toLowerCase();
  switch (clean) {
    case 'pt-br':
      return 'pt-BR';
    case 'pt-pt':
    case 'pt':
      return 'pt-PT';
    case 'zh':
    case 'zh-cn':
    case 'zh-hans':
      return 'zh';
    case 'ja':
    case 'ja-jp':
      return 'ja';
    default: {
      const exact = WEB_PLAYER_LOCALES.find((m) => m.code.toLowerCase() === clean);
      if (exact) return exact.code;
      const base = clean.split('-')[0];
      const byBase = WEB_PLAYER_LOCALES.find((m) => m.code.toLowerCase() === base);
      return byBase ? byBase.code : 'en';
    }
  }
}

/**
 * Resolves the initial player UI locale from URL `?lang=`, localStorage, or browser language.
 */
export function detectWebPlayerLocale(): WebPlayerLocale {
  try {
    if (typeof window !== 'undefined' && window.location?.search) {
      const q = new URLSearchParams(window.location.search).get('lang');
      if (q) return normalizeWebPlayerLocale(q);
    }
  } catch {
    // Ignore invalid location access.
  }
  try {
    if (typeof localStorage !== 'undefined') {
      const stored = localStorage.getItem(STORAGE_KEY);
      if (stored) return normalizeWebPlayerLocale(stored);
    }
  } catch {
    // Ignore storage unavailability.
  }
  try {
    if (typeof navigator !== 'undefined' && navigator.language) {
      return normalizeWebPlayerLocale(navigator.language);
    }
  } catch {
    // Ignore navigator unavailability.
  }
  return 'en';
}

export function saveWebPlayerLocale(locale: WebPlayerLocale): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(STORAGE_KEY, locale);
    }
  } catch {
    // Ignore storage unavailability.
  }
}

export function isRtlLocale(locale: WebPlayerLocale): boolean {
  return locale === 'ar' || locale === 'he';
}

export function getWebPlayerStrings(locale: WebPlayerLocale): WebPlayerStrings {
  return WEB_PLAYER_STRINGS[locale] ?? WEB_PLAYER_STRINGS.en;
}
