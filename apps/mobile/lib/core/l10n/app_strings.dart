import 'package:intl/intl.dart';

class AppStrings {
  const AppStrings(this.localeCode);

  final String localeCode;
  bool get isHi => localeCode == 'hi';

  String t(String key) {
    final map = isHi ? _hi : _en;
    return map[key] ?? _en[key] ?? key;
  }

  static String formatInrMinor(num? minor, {String? period}) {
    if (minor == null) return '—';
    final inr = (minor / 100).round();
    final formatted = NumberFormat('#,##,###', 'en_IN').format(inr);
    final suffix = switch (period?.toUpperCase()) {
      'MONTHLY' => '/mo',
      'ANNUAL' => '/yr',
      'DAILY' => '/day',
      'HOURLY' => '/hr',
      _ => '',
    };
    return '₹$formatted$suffix';
  }

  static String formatPayRange(num? minMinor, num? maxMinor, String? period) {
    if (minMinor == null && maxMinor == null) return 'Pay not specified';
    if (minMinor != null && maxMinor != null && minMinor != maxMinor) {
      final minInr = NumberFormat('#,##,###', 'en_IN').format((minMinor / 100).round());
      final maxInr = NumberFormat('#,##,###', 'en_IN').format((maxMinor / 100).round());
      final suffix = switch (period?.toUpperCase()) {
        'MONTHLY' => '/mo',
        'ANNUAL' => '/yr',
        'DAILY' => '/day',
        _ => '',
      };
      return '₹$minInr – ₹$maxInr$suffix';
    }
    return formatInrMinor(minMinor ?? maxMinor, period: period);
  }

  static String formatDateShort(String? iso) {
    if (iso == null || iso.isEmpty) return '—';
    final dt = DateTime.tryParse(iso);
    if (dt == null) return iso;
    return DateFormat('dd MMM yyyy').format(dt.toLocal());
  }

  static String formatDateTimeShort(String? iso) {
    if (iso == null || iso.isEmpty) return '—';
    final dt = DateTime.tryParse(iso);
    if (dt == null) return iso;
    return DateFormat('dd MMM, hh:mm a').format(dt.toLocal());
  }

  static const Map<String, String> _en = {
    'brand': 'KaamSetu',
    'tagline': 'Clear job terms, commute fit, and verified joining.',
    // Tabs
    'tab_discover': 'Discover',
    'tab_saved': 'Saved',
    'tab_activity': 'Activity',
    'tab_inbox': 'Inbox',
    'tab_profile': 'Profile',
    'tab_overview': 'Overview',
    'tab_jobs': 'Jobs',
    'tab_applicants': 'Applicants',
    'tab_interviews': 'Interviews',
    'tab_more': 'More',
    // Auth
    'sign_in': 'Sign In',
    'sign_out': 'Sign Out',
    'phone_otp': 'Phone OTP',
    'email_otp': 'Email OTP',
    'send_otp': 'Send OTP',
    'verify_otp': 'Verify & Continue',
    'demo_quick_login': 'Demo Quick Sign-In',
    // Discovery
    'search_hint': 'Search role, skill, or Hindi term (टेलीकॉलर)...',
    'filters': 'Filters',
    'apply_filters': 'Apply Filters',
    'clear_filters': 'Clear',
    'verified_employer': 'Verified Employer',
    'resume_optional': 'No resume needed',
    'resume_required': 'Resume required',
    'expired_job': 'Expired / Closed',
    'job_terms_card': 'Job Terms Card',
    'fixed_pay': 'Fixed Pay (Employer-declared)',
    'incentives': 'Incentives (Separate)',
    'shift': 'Shift & Weekly Offs',
    'commute_fit': 'Commute Estimate',
    'apply_now': 'Apply Now',
    'applied': 'Applied',
    'compare': 'Compare',
    // Offline & errors
    'offline_banner': 'You are offline. Viewing cached public jobs & saved drafts. Submissions are disabled until reconnected.',
    'offline_submit_disabled': 'Reconnect to submit',
    'terms_changed_title': 'Job terms updated — please review before submitting',
    'terms_changed_body': 'The employer updated this job while you were filling your form. Your answers are preserved below. Review the new terms and tap Submit again.',
    'retry': 'Retry',
    'refresh': 'Refresh',
    // Modes
    'candidate_mode': 'Candidate Mode',
    'recruiter_mode': 'Recruiter Mode',
    'switch_org': 'Switch Organization',
    // Recruiter KPIs
    'approved_target': 'Approved Target',
    'pending_joining': 'Pending Joining',
    'verified_joins': 'Verified Joins',
    'overdue_actions': 'Overdue Actions',
    'joining_disputes': 'Joining Disputes',
    'web_handoff': 'Open on Web',
    'pending_backend': 'Pending Vendor Integration',
  };

  static const Map<String, String> _hi = {
    'brand': 'कामसेतु',
    'tagline': 'सही वेतन, शिफ्ट, आने-जाने का समय और सत्यापित जॉइनिंग।',
    // Tabs
    'tab_discover': 'खोजें',
    'tab_saved': 'सेव किए',
    'tab_activity': 'गतिविधि',
    'tab_inbox': 'संदेश',
    'tab_profile': 'प्रोफ़ाइल',
    'tab_overview': 'सारांश',
    'tab_jobs': 'नौकरियाँ',
    'tab_applicants': 'आवेदक',
    'tab_interviews': 'इंटरव्यू',
    'tab_more': 'अधिक',
    // Auth
    'sign_in': 'साइन इन करें',
    'sign_out': 'साइन आउट',
    'phone_otp': 'फ़ोन OTP',
    'email_otp': 'ईमेल OTP',
    'send_otp': 'OTP भेजें',
    'verify_otp': 'सत्यापित करें और आगे बढ़ें',
    'demo_quick_login': 'डेमो त्वरित लॉगिन',
    // Discovery
    'search_hint': 'रोल, कौशल या हिंदी शब्द खोजें (जैसे टेलीकॉलर)...',
    'filters': 'फ़िल्टर',
    'apply_filters': 'फ़िल्टर लगाएँ',
    'clear_filters': 'हटाएँ',
    'verified_employer': 'सत्यापित नियोक्ता',
    'resume_optional': 'रिज़्यूमे ज़रूरी नहीं',
    'resume_required': 'रिज़्यूमे ज़रूरी',
    'expired_job': 'समय समाप्त / बंद',
    'job_terms_card': 'नौकरी की शर्तें कार्ड',
    'fixed_pay': 'निश्चित वेतन (नियोक्ता घोषित)',
    'incentives': 'इंसेंटिव (अलग)',
    'shift': 'शिफ्ट और साप्ताहिक अवकाश',
    'commute_fit': 'दूरी और समय अनुमान',
    'apply_now': 'अभी आवेदन करें',
    'applied': 'आवेदन किया गया',
    'compare': 'तुलना करें',
    // Offline & errors
    'offline_banner': 'आप ऑफ़लाइन हैं। सहेजी गई सार्वजनिक नौकरियाँ और ड्राफ्ट दिख रहे हैं। इंटरनेट आने तक सबमिट बंद है।',
    'offline_submit_disabled': 'सबमिट करने के लिए इंटरनेट जोड़ें',
    'terms_changed_title': 'नौकरी की शर्तें बदली हैं — सबमिट से पहले जांचें',
    'terms_changed_body': 'फ़ॉर्म भरते समय नियोक्ता ने शर्तें अपडेट कीं। आपके उत्तर सुरक्षित हैं। नई शर्तें देखें और फिर सबमिट करें।',
    'retry': 'पुनः प्रयास करें',
    'refresh': 'रिफ्रेश करें',
    // Modes
    'candidate_mode': 'उम्मीदवार मोड',
    'recruiter_mode': 'रिक्रूटर मोड',
    'switch_org': 'संगठन बदलें',
    // Recruiter KPIs
    'approved_target': 'स्वीकृत लक्ष्य',
    'pending_joining': 'जॉइनिंग लंबित',
    'verified_joins': 'सत्यापित जॉइनिंग',
    'overdue_actions': 'लंबित कार्य (Overdue)',
    'joining_disputes': 'जॉइनिंग विवाद',
    'web_handoff': 'वेब पर खोलें',
    'pending_backend': 'वेंडर एकीकरण लंबित',
  };
}
