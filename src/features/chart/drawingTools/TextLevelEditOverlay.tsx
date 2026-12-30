// =============================================================================
// FILE: TextLevelEditOverlay.tsx
//
// The small "Text Level" edit box on the chart screen. A Text Level drawing is a price line with a
// text note. When the chart WebView (the small built-in browser that draws the chart) wants the
// user to type the note, it sends the message "DRAWING_TEXT_EDIT_REQUEST" with the drawing's id
// and current text. The chart screen then shows this box near the bottom of the screen, above the
// keyboard. What the user sees: a dimmed background, a card with the title "Text Level", a text
// field with the current text (already selected), and Cancel / Done buttons.
// - Done (or the keyboard's done key) cleans the text and hands it back to the chart screen, which
//   sends it to the WebView to update the drawing.
// - Cancel, a tap on the dimmed background, or the Android back button closes the box without a
//   change.
// Pieces in order: the request type, the props, the text cleaner, the component, the styles.
// =============================================================================

// React tools, the native pieces for the pop-up box and keyboard, and the app's fast button.
import React, { useEffect, useRef, useState } from 'react';
import {
  AppState,
  Keyboard,
  KeyboardAvoidingView,
  Modal,
  Platform,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { FastPressable as Pressable } from '../../../ui/components/FastPressable';
import { MODAL_SUPPORTED_ORIENTATIONS } from '../../../ui/overlayModalProps';
import { FONT_SIZE, FONT_WEIGHT } from '../../../ui/theme/typography';

/**
 * What the WebView asks to edit: which drawing (its id) and its current text.
 */
export type TextLevelEditRequest = {
  recordId: string;
  text: string;
};

// Settings from the chart screen.
type TextLevelEditOverlayProps = {
  // Theme color for the field border and the Done button, and whether dark mode is on.
  accentColor: string;
  isDark: boolean;

  // Called when the user cancels or confirms. The box is shown only while a request is set.
  onCancel: (recordId: string) => void;
  onCommit: (recordId: string, text: string) => void;
  request: TextLevelEditRequest | null;
};

// Cleans what the user typed before it goes to the chart, so it is safe to draw as text.
const sanitizeTextLevelDraft = (value: string): string => {
  const plain = value

    // Remove anything that looks like an HTML tag.
    .replace(/<[^>]*>/g, '')

    // Turn invisible control characters (like line breaks) into spaces.
    .replace(/[\u0000-\u001F\u007F]/g, ' ')

    // Remove any leftover angle brackets.
    .replace(/[<>]/g, '')

    // Squeeze runs of spaces into one, trim the ends and keep at most 120 characters.
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120);

  // An empty result falls back to the default text "Level".
  return plain || 'Level';
};

/**
 * The pop-up box where the user types the text of a Text Level drawing.
 */
export function TextLevelEditOverlay({
  accentColor,
  isDark,
  onCancel,
  onCommit,
  request,
}: TextLevelEditOverlayProps) {
  // useRef = a box that keeps a value between redraws without causing a redraw. Here it points at
  // the text field so the code can focus it.
  const inputRef = useRef<TextInput>(null);
  const insets = useSafeAreaInsets();

  // useState = a value the screen remembers; changing it redraws the screen. Here: the text being
  // typed.
  const [draft, setDraft] = useState('Level');

  // useEffect = runs after the screen is drawn and again when the listed values change; the
  // function it returns cleans up. Here: each new edit request fills in the drawing's text and
  // focuses the field.
  useEffect(() => {
    // No request: the box is closed, nothing to prepare.
    if (!request) {
      return;
    }

    // Start from the drawing's current text, or "Level" when it has none.
    setDraft(request.text || 'Level');

    // Focus the field (which opens the keyboard) a moment later, after the pop-up has appeared.
    const focusTimer = setTimeout(() => {
      if (AppState.currentState === 'active') {
        inputRef.current?.focus();
      }
    }, 80);

    // If the request changes or the box closes first, cancel that delayed focus.
    return () => clearTimeout(focusTimer);
  }, [request]);

  // The box is open only while there is a request.
  const visible = request !== null;

  // Colors for the dimmed background, card, text, grey text and border, for dark and light mode.
  const colors = {
    backdrop: isDark ? 'rgba(2, 6, 23, 0.52)' : 'rgba(15, 23, 42, 0.22)',
    card: isDark ? '#1E1E1E' : '#FFFFFF',
    text: isDark ? '#F8FAFC' : '#111827',
    muted: isDark ? '#94A3B8' : '#64748B',
    border: isDark ? '#263244' : '#E3E8F0',
  };

  // Done: close the keyboard and hand back the cleaned text for this drawing.
  const commit = () => {
    // The box is already closed: do nothing.
    if (!request) {
      return;
    }

    Keyboard.dismiss();
    onCommit(request.recordId, sanitizeTextLevelDraft(draft));
  };

  // Cancel: close the keyboard and tell the chart screen to keep the old text.
  const cancel = () => {
    // The box is already closed: do nothing.
    if (!request) {
      return;
    }

    Keyboard.dismiss();
    onCancel(request.recordId);
  };

  if (!visible) {
    return null;
  }

  return (
    // A see-through pop-up that fades in. The Android back button cancels.
    <Modal visible={visible} transparent statusBarTranslucent navigationBarTranslucent animationType={Platform.OS === 'ios' ? 'none' : 'fade'} onRequestClose={cancel} supportedOrientations={MODAL_SUPPORTED_ORIENTATIONS}>
      {/* Moves the card up when the keyboard opens on both iOS and Android (Modal owns its own
          window outside AndroidKeyboardInsetHost). The dimmed background fills the screen. */}
      <KeyboardAvoidingView
        behavior="padding"
        enabled={Platform.OS === 'ios' || Platform.OS === 'android'}
        style={[
          styles.host,
          {
            backgroundColor: colors.backdrop,
            paddingTop: 16 + insets.top,
            paddingBottom: 16 + insets.bottom,
            paddingLeft: 16 + insets.left,
            paddingRight: 16 + insets.right,
          },
        ]}
      >
        {/* An invisible full-screen button behind the card: tapping outside the card cancels. */}
        <Pressable style={StyleSheet.absoluteFill} onPress={cancel} />

        {/* The card with the title, the text field and the buttons. */}
        <View style={[styles.panel, { backgroundColor: colors.card, borderColor: colors.border }]}>
          {/* Card title. */}
          <Text style={[styles.title, { color: colors.text }]}>Text Level</Text>

          {/* The text field. It opens focused with all text selected, so typing replaces it at
              once. At most 120 characters; the keyboard's done key confirms. */}
          <TextInput
            ref={inputRef}
            autoCapitalize="sentences"
            autoCorrect={false}
            autoFocus={AppState.currentState === 'active'}
            maxLength={120}
            returnKeyType="done"
            selectTextOnFocus
            showSoftInputOnFocus
            style={[
              styles.input,
              {
                borderColor: accentColor,
                color: colors.text,
                backgroundColor: isDark ? '#1E1E1E' : '#F8FAFC',
              },
            ]}
            value={draft}
            onChangeText={setDraft}
            onSubmitEditing={commit}
          />

          {/* Button row on the right: Cancel (grey text) and Done (filled with the theme color). */}
          <View style={styles.actions}>
            <Pressable accessibilityRole="button" onPress={cancel} style={styles.actionButton}>
              <Text style={[styles.cancelText, { color: colors.muted }]}>Cancel</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              onPress={commit}
              style={[styles.doneButton, { backgroundColor: accentColor }]}
            >
              <Text style={styles.doneText}>Done</Text>
            </Pressable>
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

// Fixed styles of the box.
const styles = StyleSheet.create({
  // Full-screen area that keeps the card at the bottom, with a margin.
  host: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'flex-end',
    padding: 16,
  },

  // The card: rounded corners, thin border and a soft shadow.
  panel: {
    width: '100%',
    maxWidth: 520,
    borderRadius: 8,
    borderWidth: StyleSheet.hairlineWidth,
    padding: 16,
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.18,
    shadowRadius: 18,
    elevation: 12,
  },

  // Bold title text.
  title: {
    fontSize: FONT_SIZE.xl,
    fontWeight: FONT_WEIGHT.uiSemibold,
    marginBottom: 12,
  },

  // The text field: rounded border, large bold text, at least 48 points tall.
  input: {
    borderRadius: 8,
    borderWidth: 1,
    fontSize: FONT_SIZE.xl,
    fontWeight: FONT_WEIGHT.regular,
    minHeight: 48,
    paddingHorizontal: 12,
  },

  // The button row, aligned to the right.
  actions: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'flex-end',
    marginTop: 14,
  },

  // The Cancel button area and its text.
  actionButton: {
    minHeight: 40,
    justifyContent: 'center',
    paddingHorizontal: 14,
  },

  cancelText: {
    fontSize: FONT_SIZE.lg,
    fontWeight: FONT_WEIGHT.uiSemibold,
  },

  // The filled Done button and its white text.
  doneButton: {
    alignItems: 'center',
    borderRadius: 8,
    justifyContent: 'center',
    minHeight: 40,
    minWidth: 82,
    paddingHorizontal: 16,
  },

  doneText: {
    color: '#FFFFFF',
    fontSize: FONT_SIZE.lg,
    fontWeight: FONT_WEIGHT.uiSemibold,
  },
});
