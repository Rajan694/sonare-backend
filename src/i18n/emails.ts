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
};
