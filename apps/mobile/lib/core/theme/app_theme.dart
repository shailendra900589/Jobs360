import 'package:material_ui/material_ui.dart';
import 'package:google_fonts/google_fonts.dart';

/// KaamSetu V3.0 Material 3 Design System matching Web Section 10 tokens.
class AppColors {
  // Light Mode Tokens
  static const Color primary = Color(0xFF14604B);
  static const Color primaryDarker = Color(0xFF0E4939);
  static const Color primarySoft = Color(0xFFE4F2EC);
  static const Color canvas = Color(0xFFF7F9F6);
  static const Color surface = Color(0xFFFFFFFF);
  static const Color surfaceAlt = Color(0xFFEEF3EE);
  static const Color textPrimary = Color(0xFF16261D);
  static const Color textSecondary = Color(0xFF475B50);
  static const Color border = Color(0xFFD5E0D9);
  static const Color amberHighlight = Color(0xFFFFF0D2);
  static const Color amberText = Color(0xFF7A4B00);
  static const Color danger = Color(0xFFB42318);
  static const Color dangerSoft = Color(0xFFFEECEB);
  static const Color success = Color(0xFF116A4B);
  static const Color successSoft = Color(0xFFE3F5EC);

  // Dark Mode Tokens
  static const Color darkPrimary = Color(0xFF86DFB6);
  static const Color darkOnPrimary = Color(0xFF0A2A1E);
  static const Color darkCanvas = Color(0xFF0E1612);
  static const Color darkSurface = Color(0xFF15201B);
  static const Color darkSurfaceAlt = Color(0xFF1D2B24);
  static const Color darkTextPrimary = Color(0xFFECF4EE);
  static const Color darkTextSecondary = Color(0xFFAEC2B6);
  static const Color darkBorder = Color(0xFF2B3D34);
  static const Color darkAmberBg = Color(0xFF3A2D14);
  static const Color darkAmberText = Color(0xFFFFD88A);
  static const Color darkDanger = Color(0xFFFF8E85);
}

class AppTheme {
  static TextTheme _buildTextTheme(TextTheme base, Color textColor, Color secondaryColor, String localeCode) {
    final isHindi = localeCode == 'hi';
    String? primaryFamily;
    List<String> fallbackFamilies = const ['Noto Sans Devanagari', 'Inter', 'sans-serif'];
    try {
      final interFamily = GoogleFonts.inter().fontFamily;
      final devFamily = GoogleFonts.notoSansDevanagari().fontFamily;
      primaryFamily = isHindi ? (devFamily ?? interFamily) : (interFamily ?? devFamily);
      fallbackFamilies = [
        ?devFamily,
        ?interFamily,
        'sans-serif',
      ];
    } catch (_) {
      primaryFamily = isHindi ? 'Noto Sans Devanagari' : 'Inter';
    }

    final themed = base.apply(
      fontFamily: primaryFamily,
      fontFamilyFallback: fallbackFamilies,
      bodyColor: textColor,
      displayColor: textColor,
    );

    return themed.copyWith(
      headlineSmall: themed.headlineSmall?.copyWith(
        color: textColor,
        fontWeight: FontWeight.w700,
        height: isHindi ? 1.38 : 1.25,
      ),
      titleLarge: themed.titleLarge?.copyWith(
        color: textColor,
        fontWeight: FontWeight.w700,
        height: isHindi ? 1.38 : 1.28,
      ),
      titleMedium: themed.titleMedium?.copyWith(
        color: textColor,
        fontWeight: FontWeight.w600,
        height: isHindi ? 1.38 : 1.3,
      ),
      bodyLarge: themed.bodyLarge?.copyWith(
        color: textColor,
        height: isHindi ? 1.48 : 1.4,
      ),
      bodyMedium: themed.bodyMedium?.copyWith(
        color: textColor,
        height: isHindi ? 1.45 : 1.38,
      ),
      bodySmall: themed.bodySmall?.copyWith(
        color: secondaryColor,
        height: isHindi ? 1.4 : 1.32,
      ),
      labelLarge: themed.labelLarge?.copyWith(
        fontWeight: FontWeight.w600,
        fontFeatures: const [FontFeature.tabularFigures()],
      ),
    );
  }

  static ThemeData light({String localeCode = 'en'}) {
    const scheme = ColorScheme(
      brightness: Brightness.light,
      primary: AppColors.primary,
      onPrimary: Colors.white,
      primaryContainer: AppColors.primarySoft,
      onPrimaryContainer: AppColors.primaryDarker,
      secondary: Color(0xFF2E5C4E),
      onSecondary: Colors.white,
      secondaryContainer: AppColors.amberHighlight,
      onSecondaryContainer: AppColors.amberText,
      tertiary: AppColors.amberText,
      onTertiary: Colors.white,
      error: AppColors.danger,
      onError: Colors.white,
      errorContainer: AppColors.dangerSoft,
      onErrorContainer: AppColors.danger,
      surface: AppColors.surface,
      onSurface: AppColors.textPrimary,
      onSurfaceVariant: AppColors.textSecondary,
      outline: AppColors.border,
      outlineVariant: Color(0xFFE4ECE7),
      shadow: Color(0x14000000),
      scrim: Color(0x66000000),
      inverseSurface: AppColors.darkSurface,
      onInverseSurface: AppColors.darkTextPrimary,
      inversePrimary: AppColors.darkPrimary,
    );

    final base = ThemeData(
      useMaterial3: true,
      colorScheme: scheme,
      scaffoldBackgroundColor: AppColors.canvas,
    );

    return base.copyWith(
      textTheme: _buildTextTheme(base.textTheme, AppColors.textPrimary, AppColors.textSecondary, localeCode),
      appBarTheme: const AppBarTheme(
        backgroundColor: AppColors.surface,
        foregroundColor: AppColors.textPrimary,
        elevation: 0,
        scrolledUnderElevation: 1,
        surfaceTintColor: Colors.transparent,
      ),
      cardTheme: CardThemeData(
        color: AppColors.surface,
        elevation: 0,
        margin: EdgeInsets.zero,
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(14),
          side: const BorderSide(color: AppColors.border),
        ),
      ),
      filledButtonTheme: FilledButtonThemeData(
        style: FilledButton.styleFrom(
          minimumSize: const Size(48, 48),
          padding: const EdgeInsets.symmetric(horizontal: 18, vertical: 12),
          shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
        ),
      ),
      outlinedButtonTheme: OutlinedButtonThemeData(
        style: OutlinedButton.styleFrom(
          minimumSize: const Size(48, 46),
          side: const BorderSide(color: AppColors.border),
          shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
        ),
      ),
      inputDecorationTheme: InputDecorationTheme(
        filled: true,
        fillColor: AppColors.surface,
        contentPadding: const EdgeInsets.symmetric(horizontal: 14, vertical: 14),
        border: OutlineInputBorder(
          borderRadius: BorderRadius.circular(12),
          borderSide: const BorderSide(color: AppColors.border),
        ),
        enabledBorder: OutlineInputBorder(
          borderRadius: BorderRadius.circular(12),
          borderSide: const BorderSide(color: AppColors.border),
        ),
        focusedBorder: OutlineInputBorder(
          borderRadius: BorderRadius.circular(12),
          borderSide: const BorderSide(color: AppColors.primary, width: 2),
        ),
      ),
      chipTheme: base.chipTheme.copyWith(
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(10)),
        side: const BorderSide(color: AppColors.border),
      ),
      navigationBarTheme: NavigationBarThemeData(
        backgroundColor: AppColors.surface,
        indicatorColor: AppColors.primarySoft,
        labelTextStyle: WidgetStateProperty.all(
          const TextStyle(fontSize: 12, fontWeight: FontWeight.w600),
        ),
      ),
    );
  }

  static ThemeData dark({String localeCode = 'en'}) {
    const scheme = ColorScheme(
      brightness: Brightness.dark,
      primary: AppColors.darkPrimary,
      onPrimary: AppColors.darkOnPrimary,
      primaryContainer: Color(0xFF1A3A2E),
      onPrimaryContainer: AppColors.darkPrimary,
      secondary: Color(0xFF9ACBB5),
      onSecondary: AppColors.darkOnPrimary,
      secondaryContainer: AppColors.darkAmberBg,
      onSecondaryContainer: AppColors.darkAmberText,
      tertiary: AppColors.darkAmberText,
      onTertiary: Color(0xFF281C00),
      error: AppColors.darkDanger,
      onError: Color(0xFF420A06),
      errorContainer: Color(0xFF4D1A15),
      onErrorContainer: Color(0xFFFFDAD6),
      surface: AppColors.darkSurface,
      onSurface: AppColors.darkTextPrimary,
      onSurfaceVariant: AppColors.darkTextSecondary,
      outline: AppColors.darkBorder,
      outlineVariant: Color(0xFF22312A),
      shadow: Color(0x55000000),
      scrim: Color(0x99000000),
      inverseSurface: AppColors.surface,
      onInverseSurface: AppColors.textPrimary,
      inversePrimary: AppColors.primary,
    );

    final base = ThemeData(
      useMaterial3: true,
      colorScheme: scheme,
      scaffoldBackgroundColor: AppColors.darkCanvas,
    );

    return base.copyWith(
      textTheme: _buildTextTheme(base.textTheme, AppColors.darkTextPrimary, AppColors.darkTextSecondary, localeCode),
      appBarTheme: const AppBarTheme(
        backgroundColor: AppColors.darkSurface,
        foregroundColor: AppColors.darkTextPrimary,
        elevation: 0,
        scrolledUnderElevation: 1,
        surfaceTintColor: Colors.transparent,
      ),
      cardTheme: CardThemeData(
        color: AppColors.darkSurface,
        elevation: 0,
        margin: EdgeInsets.zero,
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(14),
          side: const BorderSide(color: AppColors.darkBorder),
        ),
      ),
      filledButtonTheme: FilledButtonThemeData(
        style: FilledButton.styleFrom(
          minimumSize: const Size(48, 48),
          padding: const EdgeInsets.symmetric(horizontal: 18, vertical: 12),
          shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
        ),
      ),
      outlinedButtonTheme: OutlinedButtonThemeData(
        style: OutlinedButton.styleFrom(
          minimumSize: const Size(48, 46),
          side: const BorderSide(color: AppColors.darkBorder),
          shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
        ),
      ),
      inputDecorationTheme: InputDecorationTheme(
        filled: true,
        fillColor: AppColors.darkSurfaceAlt,
        contentPadding: const EdgeInsets.symmetric(horizontal: 14, vertical: 14),
        border: OutlineInputBorder(
          borderRadius: BorderRadius.circular(12),
          borderSide: const BorderSide(color: AppColors.darkBorder),
        ),
        enabledBorder: OutlineInputBorder(
          borderRadius: BorderRadius.circular(12),
          borderSide: const BorderSide(color: AppColors.darkBorder),
        ),
        focusedBorder: OutlineInputBorder(
          borderRadius: BorderRadius.circular(12),
          borderSide: const BorderSide(color: AppColors.darkPrimary, width: 2),
        ),
      ),
      navigationBarTheme: NavigationBarThemeData(
        backgroundColor: AppColors.darkSurface,
        indicatorColor: const Color(0xFF1A3A2E),
        labelTextStyle: WidgetStateProperty.all(
          const TextStyle(fontSize: 12, fontWeight: FontWeight.w600),
        ),
      ),
    );
  }
}
