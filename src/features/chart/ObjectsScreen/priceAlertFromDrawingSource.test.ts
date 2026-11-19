// =============================================================================
// FILE: priceAlertFromDrawingSource.test.ts
//
// Tests the "Create price alert" action on the Objects screen. When the user selects a drawing
// that marks one price level (a horizontal line, a horizontal ray or a text level), Objects offers
// to create a price alert. A price alert tells the user when the market reaches a chosen price.
// The Price Alerts screen must then open with that price and the chart symbol (the traded market,
// such as EURUSD) already filled in.
//
// How it checks: it reads the source code of three files as text and searches for exact code
// patterns. It does not run the screens.
// =============================================================================

// Test tools and file reading helpers.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

// Reads a project file as text, starting from the project root folder.
const readSource = (relativePath: string) =>
  readFileSync(resolve(process.cwd(), relativePath), 'utf8');

// Guarantees the whole path from drawing to a prefilled alert form stays connected. If any link
// breaks, the button would open an empty alert form or not appear at all.
test('objects screen opens price alerts prefilled from price-level drawings', () => {
  const objectsSource = readSource('src/features/chart/ObjectsScreen/ObjectsScreen.tsx');
  const actionsSource = readSource('src/features/chart/ObjectsScreen/drawingObjectActions.ts');
  const priceAlertsSource = readSource('src/features/chart/PriceAlertsScreen/PriceAlertsScreen.tsx');

  // Only the three single-price drawing kinds can make an alert, and a helper builds the alert
  // draft.
  assert.match(actionsSource, /PRICE_ALERT_DRAWING_KINDS[\s\S]*'horizontalLine'[\s\S]*'horizontalRay'[\s\S]*'textLevel'/);
  assert.match(actionsSource, /export function getDrawingObjectPriceAlertDraft/);

  // The Objects screen builds the draft from the selected drawing, shows the button, and opens the
  // alerts route with the draft price and symbol.
  assert.match(objectsSource, /getDrawingObjectPriceAlertDraft\(selectedDrawingRecord, chartSymbol\)/);
  assert.match(objectsSource, /label:\s*t\('Create price alert'\)/);
  assert.match(objectsSource, /pathname:\s*'\/chart\/alerts'/);
  assert.match(objectsSource, /price:\s*selectedDrawingPriceAlertDraft\.price/);
  assert.match(objectsSource, /symbol:\s*selectedDrawingPriceAlertDraft\.symbol/);

  // The Price Alerts screen reads the route values and uses them as the first value of its price
  // and message fields.
  assert.match(priceAlertsSource, /useLocalSearchParams<PriceAlertRouteParams>/);
  assert.match(priceAlertsSource, /const routePrefillPrice = useMemo\(\(\) => normalizeRoutePrice\(routeParams\.price\)/);
  assert.match(priceAlertsSource, /const \[price, setPrice\] = useState\(routePrefillPrice\)/);
  assert.match(priceAlertsSource, /const \[message, setMessage\] = useState\(routePrefillMessage\)/);
});
