// ============================================================================
// TEST FILE: rules for switching between saved accounts.
//
// This is a SOURCE TEST. It reads the text of AccountsScreen.tsx (and a few
// other files) and checks that the important safety and speed steps of the
// account switch are still written in the code, in the right order.
//
// WHY IT EXISTS: an account switch touches passwords, tokens and the live
// trading session. A small careless change there can log the user into the
// wrong server or leave old account data on screen. These checks are a guard.
//
// HOW TO READ IT:
// assert.match(text, /pattern/) = the text MUST contain the pattern.
// assert.doesNotMatch(text, /pattern/) = the text must NOT contain it.
// [\s\S]* inside a pattern = "any text in between".
// text.indexOf('abc') = position of 'abc' (-1 = not found).
//
// NOTE FOR EDITORS: these checks look for exact code text. If you rename a
// variable in AccountsScreen.tsx, update the matching line here too.
// ============================================================================
//
// Node's checking tool.
import assert from 'node:assert/strict';

// Read a file from disk.
import { readFileSync } from 'node:fs';

// Build a full file path.
import { resolve } from 'node:path';

// Node's test function.
import test from 'node:test';

// Small helper: read a project file and return its text.
const readSource = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8');

// TEST 1: the whole saved-account switch flow.
test('saved account switch promotes the selected account and refreshes account-scoped state', () => {
  // The text of the Accounts screen.
  const source = readSource('src/features/settings/AccountsScreen.tsx');

  // The text of the session coordinator (the code that swaps the active session).
  const coordinatorSource = readSource('src/services/brokerSessionCoordinator.ts');

  // The "account does not exist" message must be defined.
  assert.match(source, /const ACCOUNT_SWITCH_ACCOUNT_MISSING_MESSAGE =\s*'Account does not exist/);

  // Login ids are compared as trimmed text (never changed into numbers).
  assert.match(source, /const normalizeSwitchLogin = \(login: string\) => login\.trim\(\)/);

  // A flag must exist that stops two switches from running at the same time.
  assert.match(source, /const accountSwitchInFlightRef = React\.useRef\(false\)/);

  // The health cache must be created with the real health check and the warm TTL.
  assert.match(source, /createSavedAccountSwitchHealthCache\(\{[\s\S]*checkHealth: checkBrokerServerHealth,[\s\S]*ttlMs: ACCOUNT_SWITCH_BROKER_WARM_TTL_MS/);

  // The function that makes sure a broker server is healthy must exist.
  assert.match(source, /const ensureSavedAccountBrokerHealth = React\.useCallback/);

  // The function that warms a broker up before the tap must exist.
  assert.match(source, /const warmSavedAccountBroker = React\.useCallback/);

  // The saved server URL must be cleaned first.
  assert.match(source, /const savedServerUrl = normalizeBrokerServerUrl\(row\.serverUrl\)/);

  // The broker list rows must be turned into endpoint sets, and the one that
  // matches the saved server URL exactly must be picked.
  assert.match(source, /\.map\(resolveBrokerEndpointSet\)[\s\S]*\.find\(\(resolution\) => \([\s\S]*resolution\.ok[\s\S]*isBrokerServerUrlForApiBase\(savedServerUrl, resolution\.endpoints\.apiBase\)/);

  // The health check must go to the service root of that exact server.
  assert.match(source, /const serverUrl = toBrokerServiceRoot\(endpointSet\.endpoints\.apiBase\) \|\| savedServerUrl/);

  // The warm-up must never throw: its errors are swallowed.
  assert.match(source, /ensureSavedAccountBrokerHealth\(serverUrl\)\.catch\(\(\) => undefined\)/);

  // The health check must NOT use the feed status URL.
  assert.doesNotMatch(source, /checkBrokerServerHealth\(endpointSet\.endpoints\.feedStatusUrl\)/);

  // Opening a row must warm the broker before the row expands.
  assert.match(source, /if \(!isExpanded\) \{[\s\S]*warmSavedAccountBroker\(row\);[\s\S]*setExpandedAccountKey/);

  // Pressing the Switch button down must also warm the broker.
  assert.match(source, /onPressIn=\{\(\) => warmSavedAccountBroker\(row\)\}/);

  // Cut out the body of the switch function: from its first line...
  const switchStart = source.indexOf('const handleConnectSavedAccount = async (row: OtherAccountRow) => {');

  // ...up to the start of the next function.
  const switchEnd = source.indexOf('const handleRemoveSavedAccount = (row: OtherAccountRow) => {', switchStart);

  // Both markers must exist.
  assert.notEqual(switchStart, -1);
  assert.notEqual(switchEnd, -1);

  // The text of the switch function.
  const switchBody = source.slice(switchStart, switchEnd);

  // The saved password is requested first (reusing recovered password if already read, without awaiting yet).
  assert.match(switchBody, /const passwordPromise = [\s\S]*?getSavedAccountPassword\(row\.brokerId, row\.login\)/);

  // The health check is started (it is also not waited for yet).
  assert.match(switchBody, /const brokerHealthResultPromise = ensureSavedAccountBrokerHealth\(exactServerUrl\)\.then/);

  // Then the password is waited for,
  assert.match(switchBody, /const password = await passwordPromise/);

  // and then the health result.
  assert.match(switchBody, /const brokerHealthResult = await brokerHealthResultPromise/);

  // A failed health check must stop the switch with its error.
  assert.match(switchBody, /if \(!brokerHealthResult\.ok\) \{[\s\S]*throw brokerHealthResult\.error/);

  // The login is done with signInWithCredentials.
  assert.match(switchBody, /const result = await signInWithCredentials\(\{/);

  // The account that the server returns must be the account that was asked for.
  assert.match(switchBody, /normalizeSwitchLogin\(result\.accountLogin\) !== normalizeSwitchLogin\(row\.login\)/);

  // If it is another account, the switch fails with the "missing" message.
  assert.match(switchBody, /throw new Error\(ACCOUNT_SWITCH_ACCOUNT_MISSING_MESSAGE\)/);

  // A second switch while one is running must return at once.
  assert.match(switchBody, /if \(accountSwitchInFlightRef\.current\) return;/);

  // The "switch is running" flag must be set.
  assert.match(switchBody, /accountSwitchInFlightRef\.current = true/);

  // Only servers approved by the broker list can be used as routes.
  assert.match(switchBody, /const approvedRoutes = \(brokerServers \?\? \[\]\)[\s\S]*\.map\(\(broker\) => \(\{ broker, resolution: resolveBrokerEndpointSet\(broker\) \}\)\)[\s\S]*\.filter\(\(candidate\) => candidate\.resolution\.ok\)/);

  // The route must match the saved server URL exactly.
  assert.match(switchBody, /const exactSavedRoute = approvedRoutes\.find\([\s\S]*isBrokerServerUrlForApiBase\(savedServerUrl, candidate\.resolution\.endpoints\.apiBase\)/);

  // Only that exact route is used.
  assert.match(switchBody, /const approvedRoute = exactSavedRoute/);

  // There must be NO "just take the only server" shortcut.
  assert.doesNotMatch(switchBody, /approvedRoutes\.length === 1 \? approvedRoutes\[0\] : null/);

  // A clear error must exist for a saved server that is no longer in the list.
  assert.match(switchBody, /The saved broker server no longer matches the broker directory/);

  // The switch body must not call the raw health check (it must use the cache).
  assert.doesNotMatch(switchBody, /checkBrokerServerHealth\(exactServerUrl\)/);

  // ORDER CHECK 1: the health check comes before the login.
  assert.ok(
    switchBody.indexOf('ensureSavedAccountBrokerHealth(exactServerUrl)')
    < switchBody.indexOf('const result = await signInWithCredentials'),
    'exact-server health verification must finish before saved-account login',
  );

  // ORDER CHECK 2: the health check is started before the password is waited for,
  // so both run at the same time.
  assert.ok(
    switchBody.indexOf('const brokerHealthResultPromise = ensureSavedAccountBrokerHealth(exactServerUrl)')
    < switchBody.indexOf('const password = await passwordPromise'),
    'password retrieval and exact-server health must overlap on the valid route',
  );

  // ORDER CHECK 3: a missing password is handled before waiting for the health result.
  assert.ok(
    switchBody.indexOf('if (!password)')
    < switchBody.indexOf('const brokerHealthResult = await brokerHealthResultPromise'),
    'a missing saved password must redirect without waiting for broker health',
  );

  // The login must be sent to the exact server.
  assert.match(switchBody, /serverUrl: exactServerUrl/);

  // On success the user sees "Account switched successfully".
  assert.match(switchBody, /setSuccessMessage\(t\('Account switched successfully'\)\)/);

  // The saved account is updated after the screen has painted.
  assert.match(switchBody, /schedulePostAccountSwitchWork\(\(\) => \{[\s\S]*upsertSavedAccount\(\{/);

  // The exact server URL is stored with the saved account.
  assert.match(switchBody, /serverUrl: exactServerUrl,/);

  // The new session must be committed with every endpoint of the approved route.
  assert.match(switchBody, /await commitBrokerSession\(\{[\s\S]*brokerId: endpoints\.brokerId,[\s\S]*apiBase: endpoints\.apiBase,[\s\S]*feedWsBase: endpoints\.feedWsBase,[\s\S]*feedStatusUrl: endpoints\.feedStatusUrl,[\s\S]*servicesDomain: endpoints\.servicesDomain,[\s\S]*configVersion: endpoints\.configVersion/);

  // The new tokens must be committed.
  assert.match(switchBody, /credentials: \{[\s\S]*accessToken: result\.accessToken,[\s\S]*refreshToken: result\.refreshToken,[\s\S]*expiresAt: result\.expiresAtIso/);

  // The account kind (demo/real/contest) must be merged and committed.
  assert.match(
    switchBody,
    /const switchedAccountEnvironment = mergeAccountEnvironment\([\s\S]*account: \{[\s\S]*accountType: switchedAccountEnvironment\.accountType,[\s\S]*accountEnvironmentSource: switchedAccountEnvironment\.accountEnvironmentSource/,
  );

  // Old ways of saving the session by hand must not be used here.
  assert.doesNotMatch(switchBody, /persistSelectedBrokerSession|persistAuthSessionTokens|userLogin\(/);

  // A commit permission must be taken at the start.
  assert.match(switchBody, /const commitAuthorization = authorizeBrokerSessionCommit\(\)/);

  // The login request must be cancellable.
  assert.match(switchBody, /signal: loginAbortController\.signal/);

  // The commit must be done with that permission.
  assert.match(switchBody, /\}, commitAuthorization\)/);

  // The identity of the new session is captured after the commit...
  assert.match(switchBody, /const committedProvenance = getActiveBrokerSessionProvenance\(committedSession\.session\)/);

  // ...and the app data is reloaded only for that exact session.
  assert.match(switchBody, /bootstrapApp\(\{[\s\S]*accountLogin: result\.accountLogin,[\s\S]*expectedProvenance: committedProvenance/);

  // A cancelled login is handled quietly,
  assert.match(switchBody, /isLoginRequestAbortedError\(error\)/);

  // and so is a commit that is too old.
  assert.match(switchBody, /isStaleBrokerSessionCommitError\(error\)/);

  // In the end the flag and the spinner are always reset.
  assert.match(switchBody, /finally \{[\s\S]*accountSwitchInFlightRef\.current = false;[\s\S]*setConnectingKey\(null\)/);

  // ORDER CHECK 4: the spinner is shown before any waiting begins.
  assert.ok(
    switchBody.indexOf('setConnectingKey(row.key)') < switchBody.indexOf('await '),
    'the saved-account busy state must be visible before asynchronous work starts',
  );

  // Cut out the Switch button code.
  const switchButtonStart = source.indexOf('const switchButton = (');
  const switchButtonEnd = source.indexOf(');', switchButtonStart);
  const switchButton = source.slice(switchButtonStart, switchButtonEnd);

  // It must be marked disabled and busy for screen readers while switching.
  assert.match(switchButton, /accessibilityState=\{\{ disabled: isSwitching \|\| !!connectingKey, busy: isSwitching \}\}/);

  // It must have its speed-measuring label.
  assert.match(switchButton, /latencyLabel="accounts\.saved\.switch"/);

  // It must have no press delay.
  assert.match(switchButton, /unstable_pressDelay=\{0\}/);

  // The coordinator must mark the change first and then shut the old session down.
  // The coordinator owns the epoch-first teardown and cache/query reset; the
  // screen must not partially mutate the old account before the handoff commits.
  // The reset stays targeted: the public broker directory and tokenless market
  // cache survive, while every account-scoped query is still removed.
  assert.match(coordinatorSource, /const transition = beginActiveBrokerSessionTransition\(\);[\s\S]*await teardownBrokerSessionRuntime\(\)/);

  // Live quotes are reset.
  assert.match(coordinatorSource, /resetQuoteRuntimeState\(\)/);

  // Market data of the old session is reset.
  assert.match(coordinatorSource, /resetSessionMarketData\(\)/);

  // Open positions of the old session are reset.
  assert.match(coordinatorSource, /resetPositionsSessionState\(\)/);

  // The saved candle (chart) cache of the old session is reset.
  assert.match(coordinatorSource, /resetPersistedCandleCacheSession\(\)/);

  // Only data that does not belong to an account (the public broker list and the
  // public demo cache) may stay. Every other cached query is removed.
  assert.match(
    coordinatorSource,
    /const isSessionIndependentQuery[\s\S]*BROKER_SERVERS_KEY[\s\S]*ORRNN_DEMO_PUBLIC_CACHE_NAMESPACE[\s\S]*appQueryClient\.removeQueries\(\{[\s\S]*!isSessionIndependentQuery\(query\.queryKey\)/,
  );

  // Pending server changes (mutations) of the old account are dropped.
  assert.match(coordinatorSource, /appQueryClient\.getMutationCache\(\)\.clear\(\)/);

  // The whole cache must NOT be wiped blindly.
  assert.doesNotMatch(coordinatorSource, /appQueryClient\.clear\(\)/);
});

// TEST 2: a saved account that no longer exists on the broker is removed.
test('saved account switch removes stale entries when the broker reports a missing account', () => {
  // The text of the Accounts screen.
  const source = readSource('src/features/settings/AccountsScreen.tsx');

  // A function must exist that recognises the "account is missing" error.
  assert.match(source, /const isMissingSavedAccountSwitchError = \(error: unknown\) => \{/);

  // HTTP status 404 counts as missing.
  assert.match(source, /statusCode === 404/);

  // These four messages also count as missing.
  assert.match(source, /normalizedMessage\.includes\('account not found'\)/);
  assert.match(source, /normalizedMessage\.includes\('account does not exist'\)/);
  assert.match(source, /normalizedMessage\.includes\('login not found'\)/);
  assert.match(source, /normalizedMessage\.includes\('user not found'\)/);

  // But the short text "not found" alone must NOT count. It is too wide.
  assert.doesNotMatch(source, /normalizedMessage\.includes\('not found'\)/);

  // Cut out the switch function again.
  const switchStart = source.indexOf('const handleConnectSavedAccount = async (row: OtherAccountRow) => {');
  const switchEnd = source.indexOf('const handleRemoveSavedAccount = (row: OtherAccountRow) => {', switchStart);
  const switchBody = source.slice(switchStart, switchEnd);

  // The switch must check for the "missing account" error.
  assert.match(switchBody, /if \(isMissingSavedAccountSwitchError\(error\)\) \{/);

  // The stale saved account is removed from the list,
  assert.match(switchBody, /removeSavedAccount\(row\.login, row\.brokerId\)/);

  // and its saved password is removed too.
  assert.match(switchBody, /removeSavedAccountPassword\(row\.brokerId, row\.login\)\.catch\(\(\) => undefined\)/);

  // The user is told that the account does not exist.
  assert.match(switchBody, /Alert\.alert\(\s*t\('Account does not exist'\),\s*t\(ACCOUNT_SWITCH_ACCOUNT_MISSING_MESSAGE\),\s*\)/);

  // When the saved password cannot be read during switch, prompt re-login WITHOUT deleting
  // the saved account or erasing any stored password (only explicit account deletion removes them).
  const missingPasswordStart = switchBody.indexOf('const handleMissingSavedPassword = () => {');
  const missingPasswordEnd = switchBody.indexOf('const passwordPromise =', missingPasswordStart);
  assert.notEqual(missingPasswordStart, -1);
  assert.notEqual(missingPasswordEnd, -1);
  const missingPasswordBody = switchBody.slice(missingPasswordStart, missingPasswordEnd);
  assert.doesNotMatch(missingPasswordBody, /removeSavedAccount\(/);
  assert.doesNotMatch(missingPasswordBody, /removeSavedAccountPassword\(/);

  // A missing password stops the switch right away.
  assert.match(switchBody, /if \(!password\) \{\s*handleMissingSavedPassword\(\);\s*return;/);
});

// TEST 3: broker logos, the long-press delete menu, and the list.
test('accounts screen uses broker branding and opens long-press delete for other accounts', () => {
  // The text of the Accounts screen.
  const source = readSource('src/features/settings/AccountsScreen.tsx');

  // The text of the saved accounts store.
  const savedAccountsSource = readSource('src/state/savedAccounts.ts');

  // The text of the user preferences store.
  const userPreferencesSource = readSource('src/state/userPreferences/store.ts');

  // The text of the active session storage.
  const activeSessionStorageSource = readSource('src/state/activeBrokerSessionStorage.ts');

  // The app's own logo must not be used here. Broker logos are used.
  assert.doesNotMatch(source, /AppLogo/);

  // The Image component must be imported from react-native.
  assert.match(source, /import \{[^}]*\bImage\b[^}]*\} from 'react-native'/);

  // The list must be a FlatList that draws only a few rows at first.
  // Other-accounts list is virtualized: render the on-screen rows, lazy-render the rest on scroll.
  assert.match(source, /<FlatList[\s\S]*data=\{(?:isScreenFocused \? otherRows : otherRows\.slice\(0, 2\)|otherRows)\}[\s\S]*initialNumToRender=/);

  // The broker hooks must be imported.
  assert.match(source, /import \{ useBrokerConfig, useBrokerServers \} from '\.\.\/\.\.\/query\/broker'/);

  // The logo lookup table builder must exist.
  assert.match(source, /const buildBrokerLogoIndex = \(brokerServers\?: readonly BrokerServer\[\]\): BrokerLogoIndex => \{/);

  // It must be able to find a logo by broker name
  assert.match(source, /byBrokerName: Map<string, string>/);

  // and by server name.
  assert.match(source, /byServerName: Map<string, string>/);

  // Logos are stored under the broker name
  assert.match(source, /addBrokerLogoLookup\(byBrokerName, broker\.broker_name, logoUrl\)/);

  // and under the server name.
  assert.match(source, /addBrokerLogoLookup\(byServerName, broker\.server, logoUrl\)/);

  // The lookup function must exist.
  assert.match(source, /const findBrokerLogoLookup = \(/);

  // Data loading starts only after login, focus and the first paint.
  assert.match(source, /const focusDataActive = useDeferredActiveFlag\([\s\S]*isLoggedIn && isScreenFocused && firstPaintReady[\s\S]*ACCOUNTS_SCREEN_DATA_DELAY_MS/);

  // Data may also load during the short warm-up window after app start.
  assert.match(source, /const screenDataActive = focusDataActive \|\| \(isLoggedIn && dataPrewarmWindowActive\)/);

  // The broker list is loaded only when data loading is active.
  assert.match(source, /const \{ data: brokerServers \} = useBrokerServers\(screenDataActive\)/);

  // The logo table is rebuilt only when the broker list changes.
  assert.match(source, /const brokerLogoIndex = useMemo\(\(\) => buildBrokerLogoIndex\(brokerServers\), \[brokerServers\]\)/);

  // The active account logo is chosen from the table, the id, URL and names.
  assert.match(source, /const activeBrokerLogoUrl = resolveAccountBrokerLogoUrl\([\s\S]*brokerLogoIndex,[\s\S]*brokerId,[\s\S]*serverUrl: brokerServerUrl,[\s\S]*brokerName: brokerConfig\?\.broker_name,[\s\S]*serverName: brokerConfig\?\.server_name,[\s\S]*brokerLogoUrl,[\s\S]*brokerConfig\?\.logo_url,[\s\S]*\)/);

  // The logo of a saved account is chosen in the same way.
  assert.match(source, /const savedLogoUrl = sa\.brokerId === activeBrokerId[\s\S]*brokerId: sa\.brokerId,[\s\S]*serverUrl: sa\.serverUrl,[\s\S]*brokerName: sa\.server,[\s\S]*serverName: sa\.server,[\s\S]*sa\.logoUrl,[\s\S]*activeBrokerLogoUrl/);

  // The logo that will be saved falls back to the one already saved.
  assert.match(source, /const nextLogoUrl = activeBrokerLogoUrl \|\| existing\?\.logoUrl \|\| ''/);

  // The saved accounts store keeps the old logo when no new one is given.
  assert.match(savedAccountsSource, /logoUrl: account\.logoUrl \|\| existing\?\.logoUrl/);

  // User preferences keep the logo only for the same broker.
  assert.match(userPreferencesSource, /brokerLogoUrl: logoUrl \|\| \(sameBroker \? state\.brokerLogoUrl : ''\) \|\| ''/);

  // The session storage must write its manifest with the services domain and config version.
  assert.match(activeSessionStorageSource, /createActiveBrokerSessionManifest\([\s\S]*servicesDomain[\s\S]*configVersion/);

  // The logo avatar component must exist
  assert.match(source, /function BrokerLogoAvatar\(/);

  // and must draw the logo from its URL.
  assert.match(source, /source=\{\{ uri: logoUri \}\}/);

  // Cut out the top part of the active card (between two marker comments).
  const activeCardStart = source.indexOf('{/* Top: Avatar + Name */}');
  const activeCardEnd = source.indexOf('{/* Balance', activeCardStart);
  const activeCard = source.slice(activeCardStart, activeCardEnd);

  // The active card must draw the broker logo.
  assert.match(activeCard, /<BrokerLogoAvatar[\s\S]*logoUri=\{activeBrokerLogoUrl\}/);

  // Cut out the code that draws one row of the other accounts.
  const otherRowStart = source.indexOf('const SecondaryAccountCardRow = React.memo(function SecondaryAccountCardRow');
  const otherRowEnd = source.indexOf('{isExpanded && (', otherRowStart);
  const otherRow = source.slice(otherRowStart, otherRowEnd);

  // The row must draw its own logo.
  assert.match(otherRow, /<BrokerLogoAvatar[\s\S]*logoUri=\{row\.logoUrl\}/);

  // The row works out its own account kind
  assert.match(otherRow, /const environment = resolveSavedAccountEnvironmentForDisplay\(row\)/);

  // and takes the badge of that kind.
  assert.match(otherRow, /SETTINGS_ACCOUNT_ENVIRONMENT_BADGES\[environment\]/);

  // The ribbon is drawn only when it has a label.
  assert.match(otherRow, /\{!!ribbonLabel && \(/);

  // The label is translated.
  assert.match(otherRow, /const ribbonLabel = t\(environmentBadge\.label\)/);

  // The ribbon text uses the badge colour.
  assert.match(otherRow, /color: environmentBadge\.color/);

  // A long press opens the options menu of that row.
  assert.match(otherRow, /onLongPress=\{\(\) => (?:openOtherAccountOptions|onOpenOptions)\(row\)\}/);
  assert.match(source, /onOpenOptions=\{(?:openOtherAccountOptions|onOpenOtherAccountOptions)\}/);

  // There must be no separate delete button on the row.
  assert.doesNotMatch(otherRow, /secondaryDeleteButton/);

  // Cut out the function that opens the options menu of a row.
  const optionsStart = source.indexOf('const openOtherAccountOptions = (row: OtherAccountRow) => {');
  const optionsEnd = source.indexOf('const openQRSheet = (loginId: string) => {', optionsStart);
  const optionsBody = source.slice(optionsStart, optionsEnd);

  // It must show the Accounts action sheet
  assert.match(optionsBody, /showAccountsActionSheet\(\{/);

  // with a title
  assert.match(optionsBody, /title,/);

  // and with one red "Delete account" action.
  assert.match(optionsBody, /\{ label: t\('Delete account'\), danger: true, onPress: \(\) => handleRemoveSavedAccount\(row\) \}/);

  // Asking to remove a saved account only opens the confirm dialog.
  assert.match(source, /const handleRemoveSavedAccount = \(row: OtherAccountRow\) => \{\s*setDeleteTarget\(\{ type: 'saved', row \}\);/);

  // The confirm dialog is drawn only when there is something to delete.
  assert.match(source, /deleteTarget && \(/);

  // The dialog must use these four styles.
  assert.match(source, /styles\.deleteHeaderRow/);
  assert.match(source, /styles\.deleteHeaderLeft/);
  assert.match(source, /styles\.deleteCloseButton/);
  assert.match(source, /styles\.deleteAccountCard/);

  // An old style and an old text must not come back.
  assert.doesNotMatch(source, /styles\.deleteDeviceNote/);
  assert.doesNotMatch(source, /Only this device is changed/);
});

// TEST 4: an opened (expanded) other-account card looks like the active card.
test('expanded other account cards reuse the live account card shell', () => {
  // The text of the Accounts screen.
  const source = readSource('src/features/settings/AccountsScreen.tsx');

  // Cut out the style of the expanded card.
  const expandedStart = source.indexOf('secondaryCardExpanded: {');
  const expandedEnd = source.indexOf('secondaryTopRow:', expandedStart);
  const expandedStyle = source.slice(expandedStart, expandedEnd);

  // Both markers must exist.
  assert.notEqual(expandedStart, -1);
  assert.notEqual(expandedEnd, -1);

  // The style must have the same corners, border and shadow as the active card.
  assert.match(expandedStyle, /borderRadius: 16/);
  assert.match(expandedStyle, /borderColor: T\.border/);
  assert.match(expandedStyle, /shadowColor: isDark \? '#000000' : '#64748B'/);
  assert.match(expandedStyle, /shadowOffset: \{ width: 0, height: isDark \? 4 : 2 \}/);
  assert.match(expandedStyle, /shadowOpacity: isDark \? 0\.08 : 0\.06/);
  assert.match(expandedStyle, /shadowRadius: isDark \? 16 : 8/);
  assert.match(expandedStyle, /elevation: isDark \? 4 : 1/);

  // It must not use the accent glow or the highlighted border.
  assert.doesNotMatch(expandedStyle, /T\.accentGlow|T\.borderHi/);
});

// TEST 5: the "remember the active account" step cleans its data before saving.
test('accounts screen backfill normalizes optional metadata before saved-account upsert', () => {
  // The text of the Accounts screen.
  const source = readSource('src/features/settings/AccountsScreen.tsx');

  // Cut out the text from the first effect up to the live-metrics section.
  const effectStart = source.indexOf('React.useEffect(() => {');
  const effectEnd = source.indexOf('// ── Live WebSocket account metrics', effectStart);

  // Both markers must exist.
  assert.notEqual(effectStart, -1);
  assert.notEqual(effectEnd, -1);
  const effectBody = source.slice(effectStart, effectEnd);

  // The server URL falls back to the saved one, and then to empty text.
  assert.match(effectBody, /const nextServerUrl = brokerServerUrl \|\| existing\?\.serverUrl \|\| ''/);

  // The logo URL does the same.
  assert.match(effectBody, /const nextLogoUrl = activeBrokerLogoUrl \|\| existing\?\.logoUrl \|\| ''/);

  // The compare treats a missing value and empty text as the same thing.
  assert.match(effectBody, /\(existing\.serverUrl \?\? ''\) === nextServerUrl/);
  assert.match(effectBody, /\(existing\.logoUrl \?\? ''\) === nextLogoUrl/);

  // An empty URL is saved as undefined, not as empty text.
  assert.match(effectBody, /serverUrl: nextServerUrl \|\| undefined/);

  // The account kind is taken from the already checked active account state.
  assert.match(
    effectBody,
    /const nextEnvironment: AccountEnvironmentState = activeAccountType === 'unknown'[\s\S]*accountType: activeAccountType,[\s\S]*accountEnvironmentSource: activeAccountEnvironmentSource/,
  );

  // The old helper and the old strict compares must not come back.
  assert.doesNotMatch(effectBody, /mergeAccountEnvironmentForAccount\(/);
  assert.doesNotMatch(effectBody, /existing\.serverUrl === brokerServerUrl/);
  assert.doesNotMatch(effectBody, /existing\.logoUrl === nextLogoUrl/);
});

// TEST 6: login errors keep their HTTP status code.
// The switch needs that code to recognise a 404 "missing account" answer.
test('auth login errors preserve HTTP status for account switch decisions', () => {
  // The text of the auth API file.
  const source = readSource('src/api/auth.ts');

  // The helper that reads the error message from the backend must exist.
  assert.match(source, /export const extractBackendErrorMessage = \(payload: any, fallback: string\): string => \{/);

  // A failed login must build its error with the response status.
  assert.match(source, /const error = createBackendAuthError\(errorBody, response\.status, 'Login failed'\)/);

  // The error type has an optional statusCode,
  assert.match(source, /statusCode\?: number/);

  // and the status is stored on the error.
  assert.match(source, /error\.statusCode = status/);

  // The backend error code is stored too.
  // Contract v3: the gateway {"error":"<CODE>"} code is kept on the error.
  assert.match(source, /if \(code\) error\.code = code/);

  // The error must be thrown.
  assert.match(source, /throw error/);
});
