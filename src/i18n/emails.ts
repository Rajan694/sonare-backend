import type { LanguageCode } from '../shared/i18n/languages.js';

export interface EmailStrings {
  verify: {
    subject: string;
    heading: string;
    introHtml: string;
    orClickHtml: string;
    button: string;
    copyLinkPrefix: string;
    footerHtml: string;
    text: (link: string, spacedCode: string) => string;
  };
  reset: {
    subject: string;
    heading: string;
    introHtml: string;
    orClickHtml: string;
    button: string;
    copyLinkPrefix: string;
    footerHtml: string;
    text: (link: string, spacedCode: string) => string;
  };
}

export const EMAIL_TEXTS: Record<LanguageCode, EmailStrings> = {
  en: {
    verify: {
      subject: 'Verify your Sonare email address',
      heading: 'Verify your email',
      introHtml:
        'Welcome to Sonare! Enter this code in the app to verify your email address. It expires in <strong>30 minutes</strong>.',
      orClickHtml: 'Or click the button below. The link expires in <strong>24 hours</strong>.',
      button: 'Verify email',
      copyLinkPrefix: 'Or copy this link: ',
      footerHtml: 'If you did not create a Sonare account, you can ignore this email.',
      text: (link: string, spaced: string) =>
        `Welcome to Sonare!\n\nYour verification code is ${spaced}. Enter it in the app; it expires in 30 minutes.\n\nOr verify by opening this link (it expires in 24 hours):\n${link}\n\nIf you did not create an account, ignore this email.`,
    },
    reset: {
      subject: 'Reset your Sonare password',
      heading: 'Reset your password',
      introHtml:
        'You asked to reset the password of your Sonare account. Enter this code in the app to choose a new one. It expires in <strong>30 minutes</strong>.',
      orClickHtml: 'Or click the button below. The link expires in <strong>1 hour</strong>.',
      button: 'Reset password',
      copyLinkPrefix: 'Or copy this link: ',
      footerHtml: 'If you did not ask to reset your password, ignore this email. Your password will not change.',
      text: (link: string, spaced: string) =>
        `You asked to reset the password of your Sonare account.\n\nYour reset code is ${spaced}. Enter it in the app; it expires in 30 minutes.\n\nOr set a new password by opening this link (it expires in 1 hour):\n${link}\n\nIf you did not ask for this, ignore this email. Your password will not change.`,
    },
  },
  hi: {
    verify: {
      subject: 'अपना Sonare ईमेल पता सत्यापित करें',
      heading: 'अपना ईमेल सत्यापित करें',
      introHtml:
        'Sonare में आपका स्वागत है! अपना ईमेल पता सत्यापित करने के लिए यह कोड ऐप में दर्ज करें। यह <strong>30 मिनट</strong> में समाप्त हो जाएगा।',
      orClickHtml: 'या नीचे दिए गए बटन पर क्लिक करें। यह लिंक <strong>24 घंटे</strong> में समाप्त हो जाएगा।',
      button: 'ईमेल सत्यापित करें',
      copyLinkPrefix: 'या इस लिंक को कॉपी करें: ',
      footerHtml: 'यदि आपने Sonare खाता नहीं बनाया है, तो आप इस ईमेल को अनदेखा कर सकते हैं।',
      text: (link: string, spaced: string) =>
        `Sonare में आपका स्वागत है!\n\nआपका सत्यापन कोड ${spaced} है। इसे ऐप में दर्ज करें; यह 30 मिनट में समाप्त हो जाएगा।\n\nया इस लिंक को खोलकर सत्यापित करें (यह 24 घंटे में समाप्त हो जाएगा):\n${link}\n\nयदि आपने खाता नहीं बनाया है, तो इस ईमेल को अनदेखा करें।`,
    },
    reset: {
      subject: 'अपना Sonare पासवर्ड रीसेट करें',
      heading: 'अपना पासवर्ड रीसेट करें',
      introHtml:
        'आपने अपने Sonare खाते का पासवर्ड रीसेट करने का अनुरोध किया है। नया पासवर्ड चुनने के लिए यह कोड ऐप में दर्ज करें। यह <strong>30 मिनट</strong> में समाप्त हो जाएगा।',
      orClickHtml: 'या नीचे दिए गए बटन पर क्लिक करें। यह लिंक <strong>1 घंटे</strong> में समाप्त हो जाएगा।',
      button: 'पासवर्ड रीसेट करें',
      copyLinkPrefix: 'या इस लिंक को कॉपी करें: ',
      footerHtml:
        'यदि आपने अपना पासवर्ड रीसेट करने का अनुरोध नहीं किया है, तो इस ईमेल को अनदेखा करें। आपका पासवर्ड नहीं बदलेगा।',
      text: (link: string, spaced: string) =>
        `आपने अपने Sonare खाते का पासवर्ड रीसेट करने का अनुरोध किया है।\n\nआपका रीसेट कोड ${spaced} है। इसे ऐप में दर्ज करें; यह 30 मिनट में समाप्त हो जाएगा।\n\nया इस लिंक को खोलकर नया पासवर्ड सेट करें (यह 1 घंटे में समाप्त हो जाएगा):\n${link}\n\nयदि आपने इसका अनुरोध नहीं किया है, तो इस ईमेल को अनदेखा करें। आपका पासवर्ड नहीं बदलेगा।`,
    },
  },
  es: {
    verify: {
      subject: 'Verifica tu dirección de correo de Sonare',
      heading: 'Verifica tu correo',
      introHtml:
        '¡Te damos la bienvenida a Sonare! Escribe este código en la app para verificar tu dirección de correo. Expira en <strong>30 minutos</strong>.',
      orClickHtml: 'O haz clic en el botón de abajo. El enlace expira en <strong>24 horas</strong>.',
      button: 'Verificar correo',
      copyLinkPrefix: 'O copia este enlace: ',
      footerHtml: 'Si no creaste una cuenta de Sonare, puedes ignorar este correo.',
      text: (link: string, spaced: string) =>
        `¡Te damos la bienvenida a Sonare!\n\nTu código de verificación es ${spaced}. Escríbelo en la app; expira en 30 minutos.\n\nO verifica abriendo este enlace (expira en 24 horas):\n${link}\n\nSi no creaste una cuenta, ignora este correo.`,
    },
    reset: {
      subject: 'Restablece tu contraseña de Sonare',
      heading: 'Restablece tu contraseña',
      introHtml:
        'Pidiste restablecer la contraseña de tu cuenta de Sonare. Escribe este código en la app para elegir una nueva. Expira en <strong>30 minutos</strong>.',
      orClickHtml: 'O haz clic en el botón de abajo. El enlace expira en <strong>1 hora</strong>.',
      button: 'Restablecer contraseña',
      copyLinkPrefix: 'O copia este enlace: ',
      footerHtml: 'Si no pidiste restablecer tu contraseña, ignora este correo. Tu contraseña no cambiará.',
      text: (link: string, spaced: string) =>
        `Pidiste restablecer la contraseña de tu cuenta de Sonare.\n\nTu código de restablecimiento es ${spaced}. Escríbelo en la app; expira en 30 minutos.\n\nO establece una nueva contraseña abriendo este enlace (expira en 1 hora):\n${link}\n\nSi no pediste esto, ignora este correo. Tu contraseña no cambiará.`,
    },
  },
  pt: {
    verify: {
      subject: 'Verifique seu endereço de e-mail do Sonare',
      heading: 'Verifique seu e-mail',
      introHtml:
        'Boas-vindas ao Sonare! Insira este código no app para verificar seu endereço de e-mail. Ele expira em <strong>30 minutos</strong>.',
      orClickHtml: 'Ou clique no botão abaixo. O link expira em <strong>24 horas</strong>.',
      button: 'Verificar e-mail',
      copyLinkPrefix: 'Ou copie este link: ',
      footerHtml: 'Se você não criou uma conta do Sonare, pode ignorar este e-mail.',
      text: (link: string, spaced: string) =>
        `Boas-vindas ao Sonare!\n\nSeu código de verificação é ${spaced}. Insira-o no app; ele expira em 30 minutos.\n\nOu verifique abrindo este link (ele expira em 24 horas):\n${link}\n\nSe você não criou uma conta, ignore este e-mail.`,
    },
    reset: {
      subject: 'Redefina sua senha do Sonare',
      heading: 'Redefina sua senha',
      introHtml:
        'Você pediu para redefinir a senha da sua conta do Sonare. Insira este código no app para escolher uma nova. Ele expira em <strong>30 minutos</strong>.',
      orClickHtml: 'Ou clique no botão abaixo. O link expira em <strong>1 hora</strong>.',
      button: 'Redefinir senha',
      copyLinkPrefix: 'Ou copie este link: ',
      footerHtml: 'Se você não pediu para redefinir sua senha, ignore este e-mail. Sua senha não será alterada.',
      text: (link: string, spaced: string) =>
        `Você pediu para redefinir a senha da sua conta do Sonare.\n\nSeu código de redefinição é ${spaced}. Insira-o no app; ele expira em 30 minutos.\n\nOu defina uma nova senha abrindo este link (ele expira em 1 hora):\n${link}\n\nSe você não pediu isso, ignore este e-mail. Sua senha não será alterada.`,
    },
  },
  bn: {
    verify: {
      subject: 'আপনার Sonare ইমেইল ঠিকানা যাচাই করুন',
      heading: 'আপনার ইমেইল যাচাই করুন',
      introHtml:
        'Sonare-এ আপনাকে স্বাগতম! আপনার ইমেইল ঠিকানাটি যাচাই করতে এই কোডটি অ্যাপে দিন। এর মেয়াদ <strong>30 মিনিট</strong> পরে শেষ হবে।',
      orClickHtml: 'অথবা নিচের বোতামে ক্লিক করুন। এই লিংকের মেয়াদ <strong>24 ঘণ্টা</strong> পরে শেষ হবে।',
      button: 'ইমেইল যাচাই করুন',
      copyLinkPrefix: 'অথবা এই লিংকটি কপি করুন: ',
      footerHtml: 'আপনি যদি Sonare অ্যাকাউন্ট তৈরি না করে থাকেন, তবে এই ইমেইলটি উপেক্ষা করতে পারেন।',
      text: (link: string, spaced: string) =>
        `Sonare-এ আপনাকে স্বাগতম!\n\nআপনার যাচাইকরণ কোড ${spaced}। এটি অ্যাপে দিন; 30 মিনিট পরে এর মেয়াদ শেষ হবে।\n\nঅথবা এই লিংকটি খুলে যাচাই করুন (24 ঘণ্টা পরে এর মেয়াদ শেষ হবে):\n${link}\n\nআপনি যদি অ্যাকাউন্ট তৈরি না করে থাকেন, তবে এই ইমেইলটি উপেক্ষা করুন।`,
    },
    reset: {
      subject: 'আপনার Sonare পাসওয়ার্ড রিসেট করুন',
      heading: 'আপনার পাসওয়ার্ড রিসেট করুন',
      introHtml:
        'আপনি আপনার Sonare অ্যাকাউন্টের পাসওয়ার্ড রিসেট করার অনুরোধ করেছেন। নতুন পাসওয়ার্ড বেছে নিতে এই কোডটি অ্যাপে দিন। এর মেয়াদ <strong>30 মিনিট</strong> পরে শেষ হবে।',
      orClickHtml: 'অথবা নিচের বোতামে ক্লিক করুন। এই লিংকের মেয়াদ <strong>1 ঘণ্টা</strong> পরে শেষ হবে।',
      button: 'পাসওয়ার্ড রিসেট করুন',
      copyLinkPrefix: 'অথবা এই লিংকটি কপি করুন: ',
      footerHtml:
        'আপনি যদি আপনার পাসওয়ার্ড রিসেট করার অনুরোধ না করে থাকেন, তবে এই ইমেইলটি উপেক্ষা করুন। আপনার পাসওয়ার্ড বদলাবে না।',
      text: (link: string, spaced: string) =>
        `আপনি আপনার Sonare অ্যাকাউন্টের পাসওয়ার্ড রিসেট করার অনুরোধ করেছেন।\n\nআপনার রিসেট কোড ${spaced}। এটি অ্যাপে দিন; 30 মিনিট পরে এর মেয়াদ শেষ হবে।\n\nঅথবা এই লিংকটি খুলে নতুন পাসওয়ার্ড সেট করুন (1 ঘণ্টা পরে এর মেয়াদ শেষ হবে):\n${link}\n\nআপনি যদি এটি অনুরোধ না করে থাকেন, তবে এই ইমেইলটি উপেক্ষা করুন। আপনার পাসওয়ার্ড বদলাবে না।`,
    },
  },
  pa: {
    verify: {
      subject: 'ਆਪਣੀ Sonare ਈਮੇਲ ਪੱਕੀ ਕਰੋ',
      heading: 'ਆਪਣੀ ਈਮੇਲ ਪੱਕੀ ਕਰੋ',
      introHtml:
        'Sonare ਵਿੱਚ ਤੁਹਾਡਾ ਸਵਾਗਤ ਹੈ! ਆਪਣੀ ਈਮੇਲ ਪੱਕੀ ਕਰਨ ਲਈ ਇਹ ਕੋਡ ਐਪ ਵਿੱਚ ਦਾਖਲ ਕਰੋ। ਇਸ ਦੀ ਮਿਆਦ <strong>30 ਮਿੰਟਾਂ</strong> ਵਿੱਚ ਖ਼ਤਮ ਹੋ ਜਾਵੇਗੀ।',
      orClickHtml: "ਜਾਂ ਹੇਠਾਂ ਦਿੱਤੇ ਬਟਨ 'ਤੇ ਕਲਿੱਕ ਕਰੋ। ਇਸ ਲਿੰਕ ਦੀ ਮਿਆਦ <strong>24 ਘੰਟਿਆਂ</strong> ਵਿੱਚ ਖ਼ਤਮ ਹੋ ਜਾਵੇਗੀ।",
      button: 'ਈਮੇਲ ਪੱਕੀ ਕਰੋ',
      copyLinkPrefix: 'ਜਾਂ ਇਹ ਲਿੰਕ ਕਾਪੀ ਕਰੋ: ',
      footerHtml: 'ਜੇ ਤੁਸੀਂ Sonare ਖਾਤਾ ਨਹੀਂ ਬਣਾਇਆ ਹੈ, ਤਾਂ ਤੁਸੀਂ ਇਸ ਈਮੇਲ ਨੂੰ ਅਨਦੇਖਾ ਕਰ ਸਕਦੇ ਹੋ।',
      text: (link: string, spaced: string) =>
        `Sonare ਵਿੱਚ ਤੁਹਾਡਾ ਸਵਾਗਤ ਹੈ!\n\nਤੁਹਾਡਾ ਪੱਕੀਕਰਨ ਕੋਡ ${spaced} ਹੈ। ਇਸ ਨੂੰ ਐਪ ਵਿੱਚ ਦਾਖਲ ਕਰੋ; ਇਸ ਦੀ ਮਿਆਦ 30 ਮਿੰਟਾਂ ਵਿੱਚ ਖ਼ਤਮ ਹੋ ਜਾਵੇਗੀ।\n\nਜਾਂ ਇਸ ਲਿੰਕ ਨੂੰ ਖੋਲ੍ਹ ਕੇ ਈਮੇਲ ਪੱਕੀ ਕਰੋ (ਇਸ ਦੀ ਮਿਆਦ 24 ਘੰਟਿਆਂ ਵਿੱਚ ਖ਼ਤਮ ਹੋ ਜਾਵੇਗੀ):\n${link}\n\nਜੇ ਤੁਸੀਂ ਖਾਤਾ ਨਹੀਂ ਬਣਾਇਆ ਹੈ, ਤਾਂ ਇਸ ਈਮੇਲ ਨੂੰ ਅਨਦੇਖਾ ਕਰੋ।`,
    },
    reset: {
      subject: 'ਆਪਣਾ Sonare ਪਾਸਵਰਡ ਰੀਸੈਟ ਕਰੋ',
      heading: 'ਆਪਣਾ ਪਾਸਵਰਡ ਰੀਸੈਟ ਕਰੋ',
      introHtml:
        'ਤੁਸੀਂ ਆਪਣੇ Sonare ਖਾਤੇ ਦਾ ਪਾਸਵਰਡ ਰੀਸੈਟ ਕਰਨ ਦੀ ਮੰਗ ਕੀਤੀ ਹੈ। ਨਵਾਂ ਪਾਸਵਰਡ ਚੁਣਨ ਲਈ ਇਹ ਕੋਡ ਐਪ ਵਿੱਚ ਦਾਖਲ ਕਰੋ। ਇਸ ਦੀ ਮਿਆਦ <strong>30 ਮਿੰਟਾਂ</strong> ਵਿੱਚ ਖ਼ਤਮ ਹੋ ਜਾਵੇਗੀ।',
      orClickHtml: "ਜਾਂ ਹੇਠਾਂ ਦਿੱਤੇ ਬਟਨ 'ਤੇ ਕਲਿੱਕ ਕਰੋ। ਇਸ ਲਿੰਕ ਦੀ ਮਿਆਦ <strong>1 ਘੰਟੇ</strong> ਵਿੱਚ ਖ਼ਤਮ ਹੋ ਜਾਵੇਗੀ।",
      button: 'ਪਾਸਵਰਡ ਰੀਸੈਟ ਕਰੋ',
      copyLinkPrefix: 'ਜਾਂ ਇਹ ਲਿੰਕ ਕਾਪੀ ਕਰੋ: ',
      footerHtml:
        'ਜੇ ਤੁਸੀਂ ਆਪਣਾ ਪਾਸਵਰਡ ਰੀਸੈਟ ਕਰਨ ਦੀ ਮੰਗ ਨਹੀਂ ਕੀਤੀ ਹੈ, ਤਾਂ ਇਸ ਈਮੇਲ ਨੂੰ ਅਨਦੇਖਾ ਕਰੋ। ਤੁਹਾਡਾ ਪਾਸਵਰਡ ਨਹੀਂ ਬਦਲੇਗਾ।',
      text: (link: string, spaced: string) =>
        `ਤੁਸੀਂ ਆਪਣੇ Sonare ਖਾਤੇ ਦਾ ਪਾਸਵਰਡ ਰੀਸੈਟ ਕਰਨ ਦੀ ਮੰਗ ਕੀਤੀ ਹੈ।\n\nਤੁਹਾਡਾ ਰੀਸੈਟ ਕੋਡ ${spaced} ਹੈ। ਇਸ ਨੂੰ ਐਪ ਵਿੱਚ ਦਾਖਲ ਕਰੋ; ਇਸ ਦੀ ਮਿਆਦ 30 ਮਿੰਟਾਂ ਵਿੱਚ ਖ਼ਤਮ ਹੋ ਜਾਵੇਗੀ।\n\nਜਾਂ ਇਸ ਲਿੰਕ ਨੂੰ ਖੋਲ੍ਹ ਕੇ ਨਵਾਂ ਪਾਸਵਰਡ ਸੈੱਟ ਕਰੋ (ਇਸ ਦੀ ਮਿਆਦ 1 ਘੰਟੇ ਵਿੱਚ ਖ਼ਤਮ ਹੋ ਜਾਵੇਗੀ):\n${link}\n\nਜੇ ਤੁਸੀਂ ਇਸ ਦੀ ਮੰਗ ਨਹੀਂ ਕੀਤੀ ਹੈ, ਤਾਂ ਇਸ ਈਮੇਲ ਨੂੰ ਅਨਦੇਖਾ ਕਰੋ। ਤੁਹਾਡਾ ਪਾਸਵਰਡ ਨਹੀਂ ਬਦਲੇਗਾ।`,
    },
  },
};
