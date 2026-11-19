// =============================================================================
// FILE: app/settings/legal.tsx
//
// What this file does (in simple words):
// Defines the Expo Router screen for "/settings/legal", which displays built-in
// legal documents (either the Terms & Conditions or the Privacy Policy) right
// inside the app without forcing the user out to an external web browser.
//
// Why it is structured this way:
// 1. It reads the optional "?document=..." query parameter from the route URL
//    (for example "/settings/legal?document=terms" or
//    "/settings/legal?document=privacy").
// 2. Any unrecognized or missing value safely defaults to "privacy", ensuring
//    LegalDocumentScreen always receives a valid LegalDocumentKind ('terms' or
//    'privacy').
// =============================================================================

// Import useLocalSearchParams from Expo Router to read query parameters (like ?document=terms) from the route URL.
import { useLocalSearchParams } from 'expo-router';

// Import the LegalDocumentScreen UI component and the TypeScript union type ('terms' | 'privacy') for valid document kinds.
import { LegalDocumentScreen, type LegalDocumentKind } from '../../src/features/settings/LegalDocumentScreen';

// Default route component rendered by Expo Router when navigating to "/settings/legal".
export default function LegalDocumentRoute() {
  // Extract the optional "document" query parameter from the current URL.
  const { document } = useLocalSearchParams<{ document?: string }>();

  // Choose 'terms' only when explicitly requested (?document=terms); otherwise default safely to 'privacy'.
  const documentKind: LegalDocumentKind = document === 'terms' ? 'terms' : 'privacy';

  // Render the in-app legal document viewer for the resolved document kind ('terms' or 'privacy').
  return <LegalDocumentScreen document={documentKind} />;
}
