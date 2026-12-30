import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

const readSettingsScreenSource = () =>
  readFileSync(resolve(process.cwd(), 'src/features/settings/SettingsScreen/SettingsScreen.tsx'), 'utf8');

test('settings search results reuse the same routes as settings rows', () => {
  const source = readSettingsScreenSource();

  assert.match(source, /type SearchableSettingsItem = \{/);
  assert.match(source, /routePath\?: SettingsReadyRoute/);
  assert.match(source, /action\?: 'support-email'/);
  assert.match(source, /const supportEmail = getConfiguredSupportEmail\(\)/);
  assert.match(source, /const handleEmailSupport = useCallback\(async \(\) => \{/);
  assert.match(source, /buildHelpMailto\(\{/);
  assert.match(source, /Linking\.openURL\(mailtoUrl\)/);
  assert.match(source, /\{ title: 'Accounts'[\s\S]*routePath: '\/settings\/accounts' \}/);
  assert.match(source, /\{ title: 'New Account'[\s\S]*routePath: '\/register-entry' \}/);
  assert.match(source, /\{ title: 'Economic Calendar'[\s\S]*routePath: '\/settings\/economic-calendar' \}/);
  assert.match(source, /\{ title: 'Language'[\s\S]*routePath: '\/settings\/interface' \}/);
  assert.match(source, /\{ title: 'Charts'[\s\S]*action: 'charts' \}/);
  assert.match(source, /\{ title: 'Theme', sub: themeMode === 'light' \? 'Light Mode' : 'Dark Mode', icon: themeRowIconName/);
  assert.match(source, /\{ title: 'Journal'[\s\S]*routePath: '\/settings\/journal' \}/);
  assert.match(source, /\{ title: 'Support', sub: supportEmail[\s\S]*action: 'support-email' \}/);
  assert.match(source, /\{ title: 'Help', sub: 'FAQ'[\s\S]*routePath: '\/settings\/help' \}/);
  assert.match(source, /\{ title: 'About'[\s\S]*routePath: '\/settings\/about' \}/);
  assert.match(source, /const handleSearchResultPress = useCallback\(\(item: SearchableSettingsItem\) => \{/);
  assert.match(source, /item\.action === 'support-email'[\s\S]*void handleEmailSupport\(\)/);
  assert.match(source, /item\.action === 'charts'[\s\S]*handleOpenCharts\(\)/);
  assert.match(source, /openReadySettingsRoute\(item\.routePath\)/);
  assert.match(source, /const isThemeItem = item\.title === 'Theme'/);
  assert.match(source, /rightElement=\{[\s\S]*isThemeItem \? \([\s\S]*<Switch[\s\S]*testID="settings-search-theme-toggle"[\s\S]*value=\{themeMode === 'light'\}/);
  assert.match(source, /const routePath = item\.routePath/);
  assert.match(source, /onPress=\{isThemeItem \? toggleThemeMode : routePath \|\| item\.action \? \(\) => handleSearchResultPress\(item\) : undefined\}/);
  assert.match(source, /onPressIn=\{routePath \? \(\) => prepareReadySettingsRoute\(routePath\) : undefined\}/);
  assert.doesNotMatch(source, /onTouchStart=\{routePath \? \(\) => showRouteLaunchPreview\(routePath\) : undefined\}/);
  // Scrollable Settings rows stay press-on-release; only the dedicated right-edge ">" chevron activates on touch-down.
  const withoutChevronButton = source.replace(/<FastPressable[\s\S]*?testID="settings-account-chevron-button"[\s\S]*?<\/FastPressable>/, '');
  assert.doesNotMatch(withoutChevronButton, /activateOnPressIn|activateOnTouchStart/);
  assert.match(
    source,
    /testID="settings-account-chevron-button"[\s\S]*activateOnPressIn=\{Platform\.OS !== 'ios'\}[\s\S]*activateOnTouchStart=\{Platform\.OS !== 'ios'\}/,
  );
  assert.match(source, /title=\{t\('Support'\)\}[\s\S]*sub=\{supportEmail\}[\s\S]*onPress=\{handleEmailSupport\}/);
  assert.match(source, /title=\{t\('Help'\)\}[\s\S]*sub=\{t\('FAQ'\)\}[\s\S]*onPress=\{\(\) => openReadySettingsRoute\('\/settings\/help'\)\}/);
  assert.match(source, /title=\{t\('Economic Calendar'\)\}[\s\S]*onPress=\{\(\) => openReadySettingsRoute\('\/settings\/economic-calendar'\)\}/);
  assert.match(source, /title=\{t\('Language'\)\}[\s\S]*sub=\{currentLanguageNative\}[\s\S]*onPress=\{handleOpenInterface\}/);
  assert.match(source, /title=\{t\('Charts'\)\}[\s\S]*onPress=\{handleOpenCharts\}/);
  assert.match(
    source,
    /const handleOpenCharts = useCallback\(\(\) => \{\s*showFastTabVisual\('chart'\);\s*if \(!navigateMountedSidebarTab\('\/chart'\)\) \{\s*router\.navigate\('\/\(tabs\)\/chart'\);\s*\}\s*\}, \[\]\);/,
  );
  assert.doesNotMatch(source, /showChartSettingsHost|'\/chart\/settings'/);
  assert.match(source, /title=\{t\('About'\)\}[\s\S]*onPress=\{handleOpenAbout\}/);
  assert.doesNotMatch(source, /Tradays/);
  assert.doesNotMatch(source, /\{ title: 'Security'/);
  assert.doesNotMatch(source, /\{ title: 'Subscriptions'/);
  assert.doesNotMatch(source, /\{ title: 'Mailbox'/);
  assert.doesNotMatch(source, /title=\{t\('Security'\)\}|title=\{t\('Subscriptions'\)\}|title=\{t\('Mailbox'\)\}/);
  assert.doesNotMatch(source, /'\/settings\/security'|'\/settings\/subscriptions'|'\/mail'|'\/settings\/mailbox'/);
  assert.doesNotMatch(source, /\{ title: 'News'[\s\S]*routePath: '\/settings\/news' \}/);
  assert.doesNotMatch(source, /title=\{t\('News'\)\}[\s\S]*openReadySettingsRoute\('\/settings\/news'\)/);
  assert.doesNotMatch(source, /QRScannerModal|showScanner|qr-scanner|QR Scanner|setShowScanner/);
  assert.doesNotMatch(source, /MQL5 Algo Trading|\/settings\/mql5-algo-trading/);
  assert.doesNotMatch(source, /Chat & Messages|Chat and Messages|Traders Community|\/settings\/traders-community/);
  assert.doesNotMatch(source, /FAQ & Documentation|FAQs & Documentation/);
  assert.doesNotMatch(source, /feature-status|statusKey|openFeatureStatus|statusModal|title: 'OTP'|SOCIAL & ALGO|COMMUNITY/);
});

test('settings account card only shows connected status when an authenticated login session exists', () => {
  const source = readSettingsScreenSource();

  assert.match(source, /import \{ hasAuthenticatedAccountSession \} from '\.\.\/accountConnectionStatus'/);
  assert.match(source, /const isAccountConnected = hasAuthenticatedAccountSession\(isLoggedIn, accountDetails\)/);
  const accountCardStart = source.indexOf('{isAccountConnected ? (');
  const accountCardEnd = source.indexOf('styles.accountHeaderDivider', accountCardStart);
  const accountCard = source.slice(accountCardStart, accountCardEnd);
  assert.notEqual(accountCardStart, -1);
  assert.notEqual(accountCardEnd, -1);

  // The green "connected" pill was removed from the card design; connection is
  // communicated by the centered profile header rendering only for authenticated sessions.
  assert.match(accountCard, /\{displayAccountName\}/);
  assert.match(accountCard, /\{accountLoginServerLine\}/);
  assert.doesNotMatch(accountCard, /styles\.connectedPill|styles\.greenDot/);
  assert.doesNotMatch(accountCard, /styles\.connectedText|<Text[^>]*>\{t\('Connected'\)\}<\/Text>/);
  assert.doesNotMatch(source, /t\('Not connected'\)/);
});

test('Report a Bug and New Account open in the press turn like the hosted rows', () => {
  const source = readSettingsScreenSource();

  // Report a Bug reveals the retained root layer About already uses. As a
  // pushed stack route it waited on a navigation commit, so it was the slowest
  // row on the page. The row and the search result share one handler.
  assert.match(source, /import \{ showAboutDetailDestination \} from '\.\.\/aboutDetailDestinationController'/);
  assert.match(
    source,
    /const handleReportBug = useCallback\(\(\) => \{\s*primeBugReportContext\('\/settings'\);[\s\S]*?showAboutDetailDestination\('contact-developer'\);\s*\}, \[\]\)/,
  );

  assert.doesNotMatch(source, /router\.push\('\/settings\/contact-developer'\)/);
  assert.match(source, /if \(item\.action === 'report-bug'\) \{\s*handleReportBug\(\);\s*return;/);
  assert.match(source, /title=\{t\('Report a Bug'\)\}[\s\S]*onPress=\{handleReportBug\}/);

  // New Account opens a dialog that never blurs Settings, so the route guard
  // must be released at once. Held for the lock window, it made every row
  // ignore taps for 1.8s after the dialog had been opened and closed.
  const registerBranchStart = source.indexOf("openAuthFlow(undefined, 'demo');");
  const registerBranchEnd = source.indexOf('router.push(routePath as any);', registerBranchStart);
  assert.notEqual(registerBranchStart, -1);
  assert.notEqual(registerBranchEnd, -1);
  const registerBranch = source.slice(registerBranchStart, registerBranchEnd);
  assert.match(registerBranch, /warmRegisterScreen\(\);[\s\S]*routeLockRef\.current = false;\s*return;/);
  assert.doesNotMatch(registerBranch, /unlockSettingsRoute\(\)/);
});

test('New Account follows the demo broker sign-up flag in the row and in search', () => {
  const source = readSettingsScreenSource();

  assert.match(
    source,
    /resolveOrrnnDemoBrokerAuthRoute\(ORRNN_DEMO_BROKER_ID, signUpBrokerServers \?\? \[\]\)\.serverUrl/,
  );

  assert.match(source, /const showNewAccountEntry = useBrokerSignUpGate\(demoSignUpServerUrl\)\.demo/);
  assert.match(source, /\.filter\(\(item\) => showNewAccountEntry \|\| item\.routePath !== '\/register-entry'\)/);
  assert.match(
    source,
    /\{showNewAccountEntry \? \(\s*<FastPressable[\s\S]*openReadySettingsRoute\('\/register-entry'\)/,
  );
});

test('settings top account header renders high-contrast broker emblem, comma-formatted balance strip, and History-Filter-parity Android transitions', () => {
  const source = readSettingsScreenSource();
  const stylesSource = readFileSync(
    resolve(process.cwd(), 'src/features/settings/SettingsScreen/styles.ts'),
    'utf8',
  );
  const rootLayoutSource = readFileSync(
    resolve(process.cwd(), 'app/_layout.tsx'),
    'utf8',
  );

  // 1. Live balance uses comma-grouped formatting (`fmt.decimal`) inside the isolated leaf.
  assert.match(source, /const displayBalance = balanceToDisplay !== undefined \? fmt\.decimal\(balanceToDisplay\) : '---';/);
  assert.doesNotMatch(source, /fmt\.price\(balanceToDisplay\)/);

  // 2. Broker logo tile matches the active theme: dark tile in Dark Mode and soft light tile in Light Mode.
  assert.match(
    stylesSource,
    /accountAvatarLogoWrap:\s*\{\s*backgroundColor:\s*isDark \? '#161B26' : '#F1F5F9',/,
  );
  assert.doesNotMatch(
    stylesSource,
    /accountAvatarLogoWrap:\s*\{[^}]*#FFFFFF/i,
  );

  // 3. Structured Balance strip, pill badge border, and circular disclosure chevron pill.
  assert.match(source, /style=\{styles\.accountTopRow\}/);
  assert.match(source, /borderColor: accountEnvironmentBadge\.borderColor \?\? 'transparent'/);
  assert.match(source, /style=\{styles\.accountBalanceLabel\}[\s\S]*?\{t\('Balance'\)\}/);
  assert.match(source, /style=\{styles\.accountChevronPill\}/);
  assert.match(stylesSource, /accountBalanceLabel:\s*\{/);
  assert.match(stylesSource, /accountChevronPill:\s*\{/);

  // 4. Settings `>` (`/settings/accounts`) and Settings detail routes match History Filter's
  //    smooth Android native transition (`default` + `containedTransparentModal` + opaque bg),
  //    and AccountsScreen cache seeding runs on Settings focus so Frame 0 never flashes a skeleton.
  assert.match(
    source,
    /if \(isAccountConnected\) \{\s*void preloadAccountsScreen\(\)\.catch\(\(\) => undefined\);\s*\}/,
  );
  assert.match(
    rootLayoutSource,
    /const sidebarHeaderScreenOptions = \{[\s\S]*animation: 'default' as const,[\s\S]*presentation: 'containedTransparentModal' as const,[\s\S]*gestureEnabled: false,[\s\S]*contentStyle: \{ backgroundColor: T\.bg \},/,
  );
  assert.match(
    rootLayoutSource,
    /const sidebarDetailScreenOptions = \{[\s\S]*animation: 'default' as const,[\s\S]*presentation: 'containedTransparentModal' as const,[\s\S]*gestureEnabled: false,[\s\S]*contentStyle: \{ backgroundColor: T\.bg \},/,
  );
});

test('Settings header uses QuotesHeaderSearch expanding animation with lowercase input and matching search button', () => {
  const source = readSettingsScreenSource();
  const stylesSource = readFileSync(
    resolve(process.cwd(), 'src/features/settings/SettingsScreen/styles.ts'),
    'utf8',
  );
  const quotesSearchSource = readFileSync(
    resolve(process.cwd(), 'src/features/quotes/QuotesHeaderSearch.tsx'),
    'utf8',
  );

  assert.match(source, /import \{ QuotesHeaderSearch \} from '\.\.\/\.\.\/quotes\/QuotesHeaderSearch'/);
  assert.match(
    source,
    /<QuotesHeaderSearch[\s\S]*open=\{isSearching\}[\s\S]*active=\{isScreenFocused\}[\s\S]*value=\{searchQuery\}[\s\S]*onChangeText=\{setSearchQuery\}[\s\S]*onRequestClose=\{disableSearch\}[\s\S]*autoCapitalize="none"[\s\S]*inputRef=\{searchInputRef\}[\s\S]*<AppHeader/,
  );
  assert.doesNotMatch(source, /styles\.searchBarWrap/);
  assert.match(stylesSource, /headerSearchButton:\s*\{[\s\S]*width:\s*32,[\s\S]*height:\s*32,[\s\S]*borderRadius:\s*10,/);
  assert.match(quotesSearchSource, /autoCapitalize = 'characters'/);
  assert.match(quotesSearchSource, /inputRef: externalInputRef/);
});
