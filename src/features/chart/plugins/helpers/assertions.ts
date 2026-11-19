// =============================================================================
// FILE: assertions.ts
//
// Two small safety checks for the chart drawing plugins. They return the value when it is there,
// and stop with an error when it is missing. This lets the code use a value that may be empty (for
// example the chart before a shape is attached) without writing the same check every time, and
// tells the type checker the value is now known. Used by the plugin base class and the rectangle
// drawing tool.
// =============================================================================

/**
 * Lightweight-Charts Plugin Helper: Assertions
 * 
 * TypeScript type-guard utilities strictly enforcing variable definitions 
 * during complex charting object lifecycle moments (e.g. throwing if 
 * a Coordinate is null when a draw call is requested).
 */

// Type-only versions: an always-missing value never returns; any other value returns its type.
export function ensureDefined(value: undefined): never;

export function ensureDefined<T>(value: T | undefined): T;

/**
 * Returns the value, or throws "Value is undefined" when it is missing.
 */
export function ensureDefined<T>(value: T | undefined): T {
	if (value === undefined) {
		throw new Error('Value is undefined');
	}

	return value;
}

// Type-only versions for values that may be null.
export function ensureNotNull(value: null): never;

export function ensureNotNull<T>(value: T | null): T;

/**
 * Returns the value, or throws "Value is null" when it is null.
 */
export function ensureNotNull<T>(value: T | null): T {
	if (value === null) {
		throw new Error('Value is null');
	}

	return value;
}
