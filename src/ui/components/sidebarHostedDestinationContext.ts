import { createContext } from 'react';

/**
 * Set to `true` inside `SidebarDestinationHost` so pre-mounted sidebar destination
 * screens know from Frame 0 (before focus commits) that they are hosted by the Sidebar
 * rather than pushed onto the native Stack from Settings.
 */
export const SidebarHostedDestinationContext = createContext(false);
