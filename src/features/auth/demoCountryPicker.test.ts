import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { runInNewContext } from 'node:vm';
import test from 'node:test';
import ts from 'typescript';
import * as phoneCountries from './phoneCountries';
import { filterActionSheetActions } from '../../ui/components/ActionSheet/search';
import { demoRegistrationBody, validateDemoForm } from '../../api/guestAuthentication';
import { FONT_SIZE, FONT_WEIGHT } from '../../ui/theme/typography';

type Element = { type: string; props: Record<string, any>; children: unknown[] };

const source = readFileSync(resolve(process.cwd(), 'src/features/auth/DemoAccountScreen.tsx'), 'utf8');

const compiled = ts.transpileModule(source, {
  compilerOptions: { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.React },
}).outputText;

// Execute the screen's handlers and rendered props without a native runtime.
// Native sheet visibility/animation contracts are covered by ActionSheet tests.
function createForm(platform: 'android' | 'ios' = 'android', extraProps: Record<string, unknown> = {}) {
  const slots: unknown[] = [];
  let cursor = 0;
  const react = {
    createElement: (type: string, props: Element['props'], ...children: unknown[]): Element => ({ type, props: props ?? {}, children }),
    useState: (initial: unknown) => {
      const slot = cursor++;
      if (!(slot in slots)) slots[slot] = typeof initial === 'function' ? initial() : initial;
      return [slots[slot], (value: unknown) => { slots[slot] = typeof value === 'function' ? value(slots[slot]) : value; }];
    },
    useRef: (initial: unknown) => {
      const slot = cursor++;
      if (!(slot in slots)) slots[slot] = { current: initial };
      return slots[slot];
    },
    useMemo: (factory: () => unknown) => factory(),
    useEffect: () => { },
  };

  const openedUrls: string[] = [];
  const alerts: Array<{ title: string; message?: string }> = [];
  let openUrlImpl: (url: string) => unknown = (url: string) => {
    openedUrls.push(url);
    return Promise.resolve(true);
  };
  const modules: Record<string, unknown> = {
    react: { ...react, default: react },
    'react-native': {
      ActivityIndicator: 'ActivityIndicator',
      Alert: { alert: (title: string, message?: string) => { alerts.push({ title, message }); } },
      KeyboardAvoidingView: 'KeyboardAvoidingView', ScrollView: 'ScrollView',
      Text: 'Text', TextInput: 'TextInput', View: 'View', Keyboard: { dismiss() { } },
      Linking: { openURL: (url: string) => openUrlImpl(url) },
      Platform: { OS: platform }, useWindowDimensions: () => ({ width: 390, fontScale: 1 }),
    },
    '@expo/vector-icons': { Ionicons: 'Ionicons' },
    '@expo/vector-icons/Ionicons': { __esModule: true, default: 'Ionicons' },
    'react-native-svg': { __esModule: true, default: 'Svg', Path: 'Path' },
    'expo-linear-gradient': { LinearGradient: 'LinearGradient' },
    'react-native-safe-area-context': { useSafeAreaInsets: () => ({ top: 24, bottom: 24, left: 0, right: 0 }) },
    '../../ui/components/FastPressable': { FastPressable: 'Pressable' },
    '../../ui/theme/useTheme': { useTheme: () => ({ trading: { buy: { primary: '#008000' } } }) },
    '../../ui/theme/typography': { FONT_SIZE, FONT_WEIGHT },
    '../../state/themeMode': { useThemeMode: () => 'light' },
    '../../i18n/useTranslation': { useTranslation: () => ({ t: (value: string) => value }) },
    '../../hooks/useAppForeground': { useAppForeground: () => true },
    './demoAccountStyles': { makeDemoAccountStyles: () => ({}) },
    '../../api/guestAuthentication': { validateDemoForm },
    '../../ui/components/ActionSheet': { ActionSheet: 'ActionSheet' },
    './phoneCountries': phoneCountries,
    './autofillHighlightReset': {
      useAutofillHighlightReset: <K extends string>() => ({
        getFieldKey: (field: K) => `${field}-0`,
        handleFieldChange: () => {},
        flushField: () => {},
        handleFieldFocus: () => {},
        handleFieldBlur: () => {},
        isFieldShielded: () => false,
        getFieldShieldStyle: () => undefined,
        showFieldFallbackCaret: () => false,
      }),
    },
  };

  const exports: { DemoAccountScreen?: (props: Record<string, unknown>) => Element } = {};
  runInNewContext(compiled, {
    exports, require: (name: string) => {
      assert.ok(name in modules, `unmocked native dependency: ${name}`);
      return modules[name];
    },
  });

  let tree: Element;
  const submitted: ReturnType<typeof demoRegistrationBody>[] = [];
  const props = {
    name: 'Test Trader', email: 'test@example.com', phone: '+19876543210', investorPassword: '', password: 'Password123', confirmation: '',
    brokerId: 'test', brokerOptions: [], brokerName: 'Test Broker', busy: false, disabled: false,
    onNameChange: (value: string) => { props.name = value; },
    onEmailChange: (value: string) => { props.email = value; },
    onPhoneChange: (value: string) => { props.phone = value; },
    onPasswordChange: (value: string) => { props.password = value; },
    onInvestorPasswordChange: (value: string) => { props.investorPassword = value; },
    onConfirmationChange: (value: string) => { props.confirmation = value; },
    onSubmit: () => { submitted.push(demoRegistrationBody(props, props.brokerId)); },
  };

  const render = () => {
    cursor = 0;
    tree = exports.DemoAccountScreen!({ ...props, ...extraProps });
  };

  const findAll = (predicate: (element: Element) => boolean): Element[] => {
    const found: Element[] = [];
    const visit = (value: unknown) => {
      if (Array.isArray(value)) { value.forEach(visit); return; }
      if (!value || typeof value !== 'object' || !('children' in value)) return;
      const element = value as Element;
      if (predicate(element)) found.push(element);
      visit(element.children);
    };

    visit(tree);

    return found;
  };

  const find = (predicate: (element: Element) => boolean): Element => {
    const visit = (value: unknown): Element | undefined => {
      if (Array.isArray(value)) return value.map(visit).find(Boolean);
      if (!value || typeof value !== 'object' || !('children' in value)) return;
      const element = value as Element;

      return predicate(element) ? element : visit(element.children);
    };

    const result = visit(tree);
    assert.ok(result, 'requested form control is missing');

    return result;
  };

  render();

  return {
    render,
    find,
    findAll,
    root: () => tree,
    submitted,
    openedUrls,
    alerts,
    setOpenUrlImpl: (impl: (url: string) => unknown) => { openUrlImpl = impl; },
    props,
    labels: () => {
      const labels: string[] = [];
      const visit = (value: unknown) => {
        if (Array.isArray(value)) { value.forEach(visit); return; }
        if (!value || typeof value !== 'object' || !('children' in value)) return;
        const element = value as Element;
        if (element.type === 'Text') labels.push(element.children.filter(child => typeof child === 'string').join(''));
        visit(element.children);
      };

      visit(tree); return labels;
    },
    picker: () => find(element => element.type === 'ActionSheet' && element.props.title === 'Select country code').props,
    countryButton: () => find(element => element.type === 'Pressable' && element.props.accessibilityLabel?.startsWith('Select country code:')).props,
    phoneInput: () => find(element => element.type === 'TextInput' && element.props.accessibilityLabel === 'Mobile number').props,
  };
}

test('the country selector stays populated and can change countries repeatedly without losing the mobile number', () => {
  const form = createForm();
  form.phoneInput().onChangeText('9876543210');
  form.render();
  for (const code of ['IN', 'GB', 'US', 'AE', 'IN']) {
    assert.equal(form.picker().visible, false);
    assert.equal(form.picker().actions.length, phoneCountries.PHONE_COUNTRIES.length);
    form.countryButton().onPress();
    form.render();
    const picker = form.picker();
    assert.equal(picker.visible, true);
    assert.equal(picker.immediateHostHideOnClose, true, 'a retained country picker must finish closing before a new open');
    assert.equal(picker.runActionAfterClose, false, 'selection must update in the same interaction');
    const country = phoneCountries.PHONE_COUNTRIES.find(value => value.code === code)!;
    const action = picker.actions.find((value: { subtitle: string }) => value.subtitle.startsWith(`${code} ·`));
    assert.equal(action.disabled, false);
    action.onPress();
    picker.onClose();
    form.render();
    assert.equal(form.countryButton().accessibilityLabel, `Select country code: ${country.name}, ${country.dialCodes[0]}`);
    assert.equal(form.phoneInput().value, '9876543210');
    assert.equal(form.picker().visible, false);
  }
});

for (const platform of ['android', 'ios'] as const) {
  test(`${platform}: country searches select the matching record and preserve the typed number`, () => {
    const form = createForm(platform);
    form.phoneInput().onChangeText('9876543210'); form.render();
    for (const [query, code] of [['ind', 'IN'], ['91', 'ER'], ['29', 'ER'], ['+291', 'ER'], ['id', 'ID'], ['', 'US']]) {
      form.countryButton().onPress(); form.render();
      const matches = filterActionSheetActions<{ key: string; label: string; onPress: () => void }>(form.picker().actions, query, value => value);
      if (query === 'ind') assert.equal(matches.some(action => action.key === 'AR'), false);
      const action = matches.find(value => value.key === code);
      assert.ok(action, `${query} must include ${code}`);
      action.onPress(); form.picker().onClose(); form.render();
      const country = phoneCountries.PHONE_COUNTRIES.find(value => value.code === code)!;
      assert.equal(form.countryButton().accessibilityLabel, `Select country code: ${country.name}, ${country.dialCodes[0]}`);
      assert.equal(form.phoneInput().value, '9876543210');
      assert.equal(form.picker().actions.filter((value: any) => value.selected).length, 1);
    }
  });

  test(`${platform}: mandatory API fields validate strictly, investor password stays optional, and Initial balance hides unless API provides it`, () => {
    const form = createForm(platform);
    const input = (label: string) => form.find(element => element.type === 'TextInput' && element.props.accessibilityLabel === label).props;
    const register = () => form.find(element => element.props.accessibilityLabel === 'Register demo account').props.onPress();
    assert.equal(form.labels().filter(label => label === 'Master password').length, 1);
    assert.equal(form.labels().includes('Initial balance'), false, 'Initial balance must stay hidden when API does not return one');
    assert.equal(input('Investor password').editable, true);
    assert.equal(input('Investor password').secureTextEntry, true);
    assert.equal(input('Investor password').autoComplete, 'new-password');
    assert.equal(input('Investor password').textContentType, 'newPassword');
    assert.equal(input('Investor password').autoCapitalize, 'none');
    assert.equal(input('Investor password').autoCorrect, false);
    form.find(element => element.props.accessibilityLabel === 'Show investor password').props.onPress(); form.render();
    assert.equal(input('Investor password').secureTextEntry, false);
    assert.equal(input('Master password').secureTextEntry, true);
    form.find(element => element.props.accessibilityLabel === 'Hide investor password').props.onPress(); form.render();
    assert.equal(input('Master password').secureTextEntry, true);
    assert.equal(input('Master password').autoComplete, 'new-password');
    form.find(element => element.props.accessibilityLabel === 'Show master password').props.onPress(); form.render();
    assert.equal(input('Master password').secureTextEntry, false);
    assert.equal(input('Investor password').secureTextEntry, true);
    form.find(element => element.props.accessibilityLabel === 'Hide master password').props.onPress(); form.render();
    assert.equal(input('Master password').secureTextEntry, true);
    form.find(element => element.props.accessibilityRole === 'checkbox').props.onPress();

    // Phone and Last name are required by Manager API
    input('Mobile number').onChangeText(''); form.render(); register(); form.render();
    assert.equal(form.submitted.length, 0);
    assert.ok(form.labels().includes('Enter your phone number.'));
    input('Mobile number').onChangeText('9876543210'); form.render();

    input('Last name').onChangeText(''); form.render(); register(); form.render();
    assert.equal(form.submitted.length, 0);
    assert.ok(form.labels().includes('Enter your last name.'));
    input('Last name').onChangeText('Trader'); form.render();

    // Master password + confirmation validation
    input('Master password').onChangeText('short'); form.render(); register(); form.render();
    assert.equal(form.submitted.length, 0);
    assert.ok(form.labels().includes('Master password: use at least 8 characters, including a letter and a number.'));
    input('Master password').onChangeText(' Secret123! '); register(); form.render();
    input('Confirm master password').onChangeText('Secret123!'); form.render(); register(); form.render();
    assert.equal(form.submitted.length, 0);
    assert.ok(form.labels().includes('Master passwords must match exactly.'));
    input('Confirm master password').onChangeText(' Secret123! '); form.render();

    // Optional investor password rejects weak non-empty values, accepts blank
    for (const invalid of ['short', 'abcdefgh', '12345678']) {
      input('Investor password').onChangeText(invalid); register(); form.render();
      assert.equal(form.submitted.length, 0);
      assert.ok(form.labels().includes('Investor password: use at least 8 characters, including a letter and a number.'));
    }

    // Submitting without optional investor password succeeds and sends formatted phone
    input('Investor password').onChangeText(''); form.render(); register();
    assert.deepEqual(form.submitted, [{
      name: 'Test Trader', first_name: 'Test', last_name: 'Trader', email: 'test@example.com', username: 'test@example.com',
      phone: '+19876543210', password: ' Secret123! ', broker_id: 'test',
    }]);

    // Submitting with optional investor password includes investor_pass
    input('Investor password').onChangeText(' Investor456! ');
    register();
    assert.equal(form.submitted.length, 2);
    assert.equal((form.submitted[1] as any).investor_pass, ' Investor456! ');

    form.props.busy = true; form.render();
    assert.equal(input('Master password').editable, false);
    assert.equal(input('Investor password').editable, false);
    assert.equal(form.find(element => element.props.accessibilityLabel === 'Show investor password').props.disabled, true);
    assert.equal(input('Confirm master password').editable, false);
    register(); assert.equal(form.submitted.length, 2);

    // When API supplies an initialBalance, the UI renders it
    const withBalance = createForm(platform, { initialBalance: 10000 });
    assert.equal(withBalance.labels().includes('Initial balance'), true);
    assert.equal(withBalance.labels().includes('10000'), true);
  });
}

test('the display-only preview shows the same fields but takes no input and mounts no pickers', () => {
  const interactive = createForm();
  const preview = createForm('android', { preview: true });
  const inputs = (form: ReturnType<typeof createForm>) => form.findAll(element => element.type === 'TextInput');
  const labels = (form: ReturnType<typeof createForm>) => form.labels();

  // Same form, field for field, so the launch cover matches the dialog.
  assert.deepEqual(labels(preview), labels(interactive));
  assert.equal(inputs(preview).length, inputs(interactive).length);
  assert.ok(inputs(preview).length >= 7);

  for (const input of inputs(preview)) {
    assert.equal(input.props.editable, false, `${input.props.accessibilityLabel} must not accept input in the preview`);
    assert.equal(input.props.importantForAutofill, 'no');
  }

  for (const input of inputs(interactive)) {
    assert.equal(input.props.editable, true);
    assert.equal(input.props.importantForAutofill, undefined);
  }

  assert.equal(preview.root().props.pointerEvents, 'none');
  assert.equal(interactive.root().props.pointerEvents, undefined);
  assert.equal(preview.findAll(element => element.type === 'ActionSheet').length, 0, 'the preview keeps no hidden pickers');
  assert.equal(interactive.findAll(element => element.type === 'ActionSheet').length, 2);
});

test('searching, cancelling and reopening country selection preserves the current choice', () => {
  const form = createForm();
  const initialLabel = form.countryButton().accessibilityLabel;
  form.countryButton().onPress();
  form.render();
  const matches = filterActionSheetActions(form.picker().actions, '+91', value => value);
  assert.equal(matches.length, 1);
  form.picker().onClose();
  form.render();
  form.countryButton().onPress();
  form.render();
  assert.equal(form.picker().visible, true);
  assert.equal(form.picker().actions.length, phoneCountries.PHONE_COUNTRIES.length);
  assert.equal(form.countryButton().accessibilityLabel, initialLabel);
  const antarctica = form.picker().actions.find((value: { subtitle: string }) => value.subtitle.startsWith('AQ ·'));
  assert.equal(antarctica.disabled, true);
});

test('Terms and Conditions and Privacy Policy open external RTX5 legal links by default and honor valid broker HTTPS overrides', async () => {
  const defaultForm = createForm('android');
  const termsLink = defaultForm.find(
    element => element.type === 'Text' && element.children.includes('Terms and Conditions'),
  );
  const privacyLink = defaultForm.find(
    element => element.type === 'Text' && element.children.includes('Privacy Policy'),
  );

  assert.equal(termsLink.props.accessibilityRole, 'link');
  assert.equal(privacyLink.props.accessibilityRole, 'link');
  assert.equal(typeof termsLink.props.onPress, 'function');
  assert.equal(typeof privacyLink.props.onPress, 'function');

  termsLink.props.onPress();
  privacyLink.props.onPress();
  assert.deepEqual(defaultForm.openedUrls, [
    'https://rtx5.orrnn.com/terms-conditions',
    'https://rtx5.orrnn.com/privacy-policy',
  ]);

  // Invalid / insecure broker URLs fall back to the canonical RTX5 HTTPS links.
  const insecureForm = createForm('ios', {
    termsUrl: 'http://insecure.example.com/terms',
    privacyUrl: '/relative-privacy',
  });
  insecureForm.find(e => e.type === 'Text' && e.children.includes('Terms and Conditions')).props.onPress();
  insecureForm.find(e => e.type === 'Text' && e.children.includes('Privacy Policy')).props.onPress();
  assert.deepEqual(insecureForm.openedUrls, [
    'https://rtx5.orrnn.com/terms-conditions',
    'https://rtx5.orrnn.com/privacy-policy',
  ]);

  // Broker-supplied HTTPS URLs override the defaults cleanly (trimmed).
  const brokerOverrideForm = createForm('ios', {
    termsUrl: ' https://broker.example.com/terms ',
    privacyUrl: ' https://broker.example.com/privacy ',
  });
  brokerOverrideForm.find(e => e.type === 'Text' && e.children.includes('Terms and Conditions')).props.onPress();
  brokerOverrideForm.find(e => e.type === 'Text' && e.children.includes('Privacy Policy')).props.onPress();
  assert.deepEqual(brokerOverrideForm.openedUrls, [
    'https://broker.example.com/terms',
    'https://broker.example.com/privacy',
  ]);

  // If Linking.openURL rejects, fall back to an Alert displaying the URL.
  defaultForm.setOpenUrlImpl(() => Promise.reject(new Error('cannot open')));
  termsLink.props.onPress();
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(defaultForm.alerts, [
    { title: 'Terms and Conditions', message: 'https://rtx5.orrnn.com/terms-conditions' },
  ]);
});
