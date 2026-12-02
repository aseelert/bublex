import { useState, useMemo, useEffect } from 'react';
import { Search, X } from 'lucide-react';
import * as LucideIcons from 'lucide-react';
import type { LucideIcon } from 'lucide-react';

// Common icons used in the app (from accountBrand.ts)
const COMMON_ICONS = [
  'Building2', 'Rocket', 'Shield', 'Target', 'Plane', 'Cpu', 'Cog', 'Ship', 
  'Zap', 'Signal', 'ShoppingBag', 'Truck', 'Leaf', 'Car', 'Tv', 'TestTube', 
  'Wrench', 'Glasses', 'Briefcase', 'Users', 'UserCog', 'Star', 'Database',
  'FileText', 'Monitor', 'Image', 'MessageSquare', 'Plus', 'Edit', 'Trash2'
];

// Get all available icons from lucide-react
// Filter out non-icon exports (types, constants, etc.)
const ALL_ICONS = (() => {
  try {
    const allKeys = Object.keys(LucideIcons);
    console.log(`IconColorSelector: Total keys in LucideIcons: ${allKeys.length}`);
    
    const skipNames = new Set([
      'LucideIcon', 
      'createLucideIcon',
      'IconProps',
      'IconNode',
      'Icon',
      'defaultProps',
      'default',
      '__esModule'
    ]);
    
    // Track both base names and Icon-suffixed names
    const iconBaseNames = new Set<string>();
    
    for (const name of allKeys) {
      // Skip if it's in the skip list
      if (skipNames.has(name)) continue;
      
      // Skip if it doesn't start with uppercase (not an icon component)
      if (name.length === 0 || name[0] !== name[0].toUpperCase()) continue;
      
      // Skip if it starts with "Icon" but doesn't end with "Icon" (e.g., "IconProps", "IconNode")
      // But allow names that end with "Icon" (e.g., "ShipIcon", "ZapIcon")
      if (name.startsWith('Icon') && !name.endsWith('Icon')) continue;
      
      const icon = LucideIcons[name as keyof typeof LucideIcons];
      
      // React components can be functions or objects (forwardRef components)
      if (icon && (typeof icon === 'function' || typeof icon === 'object')) {
        // If it ends with "Icon", extract the base name (e.g., "ZapIcon" -> "Zap")
        if (name.endsWith('Icon')) {
          const baseName = name.slice(0, -4); // Remove "Icon" suffix
          if (baseName.length > 0 && baseName[0] === baseName[0].toUpperCase()) {
            // Add the base name (e.g., "Zap" from "ZapIcon")
            iconBaseNames.add(baseName);
          }
        } else {
          // Base name - check if there's also an "Icon" version
          // If both exist, we prefer the base name, so add it
          // If only base exists, add it
          iconBaseNames.add(name);
        }
      }
    }
    
    // Convert set to sorted array
    const iconArray = Array.from(iconBaseNames).sort();
    
    console.log(`IconColorSelector: Found ${iconArray.length} valid icons from lucide-react`);
    if (iconArray.length > 0) {
      console.log(`IconColorSelector: Sample icons (first 10): ${iconArray.slice(0, 10).join(', ')}`);
      // Verify some common icons exist
      const testIcons = ['Zap', 'Truck', 'Building2', 'Rocket', 'Ship'];
      testIcons.forEach(testIcon => {
        const exists = iconArray.includes(testIcon);
        const hasBase = testIcon in LucideIcons;
        const hasIcon = `${testIcon}Icon` in LucideIcons;
        console.log(`IconColorSelector: Icon "${testIcon}" - in array: ${exists}, base in LucideIcons: ${hasBase}, Icon suffix in LucideIcons: ${hasIcon}`);
      });
    } else {
      console.error('IconColorSelector: ERROR - No icons found!');
      console.log('IconColorSelector: Total keys:', allKeys.length);
      console.log('IconColorSelector: First 50 keys:', allKeys.slice(0, 50));
      // Try to find any icon that's a function
      const sampleKeys = allKeys.slice(0, 30);
      let functionCount = 0;
      sampleKeys.forEach(key => {
        try {
          const val = LucideIcons[key as keyof typeof LucideIcons];
          const isFunc = typeof val === 'function';
          if (isFunc) functionCount++;
          if (sampleKeys.indexOf(key) < 10) { // Only log first 10 to avoid spam
            console.log(`IconColorSelector: Key "${key}" - type: ${typeof val}, is function: ${isFunc}`);
          }
        } catch (e) {
          console.log(`IconColorSelector: Key "${key}" - error accessing: ${e}`);
        }
      });
      console.log(`IconColorSelector: Found ${functionCount} functions in first 30 keys`);
      
      // If we still have no icons, try a different approach - just get all keys that are functions
      if (iconArray.length === 0) {
        console.log('IconColorSelector: Trying alternative approach - collecting all function keys');
        const allFunctionKeys: string[] = [];
        for (const key of allKeys) {
          if (skipNames.has(key)) continue;
          if (key.length === 0 || key[0] !== key[0].toUpperCase()) continue;
          if (key.startsWith('Icon') && !key.endsWith('Icon')) continue;
          try {
            const val = LucideIcons[key as keyof typeof LucideIcons];
            // Accept both functions and objects (React components)
            if (val && (typeof val === 'function' || typeof val === 'object')) {
              if (key.endsWith('Icon')) {
                const baseName = key.slice(0, -4);
                if (baseName.length > 0) {
                  allFunctionKeys.push(baseName); // Remove "Icon" suffix
                }
              } else {
                allFunctionKeys.push(key);
              }
            }
          } catch (e) {
            // Ignore
          }
        }
        const uniqueKeys = Array.from(new Set(allFunctionKeys)).sort();
        console.log(`IconColorSelector: Alternative approach found ${uniqueKeys.length} icons`);
        if (uniqueKeys.length > 0) {
          console.log(`IconColorSelector: Sample from alternative: ${uniqueKeys.slice(0, 10).join(', ')}`);
          return uniqueKeys;
        }
      }
    }
    
    return iconArray;
  } catch (error) {
    console.error('IconColorSelector: Error loading icons:', error);
    // Return at least the common icons as fallback
    return COMMON_ICONS.filter(name => {
      try {
        const icon = LucideIcons[name as keyof typeof LucideIcons] || LucideIcons[`${name}Icon` as keyof typeof LucideIcons];
        return typeof icon === 'function';
      } catch {
        return false;
      }
    });
  }
})();

interface IconColorSelectorProps {
  iconName?: string;
  color?: string;  // Background color
  iconColor?: string;  // Icon color
  onIconChange: (iconName: string) => void;
  onColorChange: (color: string) => void;  // Background color change
  onIconColorChange: (iconColor: string) => void;  // Icon color change
}

function IconColorSelector({ iconName, color, iconColor, onIconChange, onColorChange, onIconColorChange }: IconColorSelectorProps) {
  const [iconSearch, setIconSearch] = useState('');
  const [showIconPicker, setShowIconPicker] = useState(false);
  const [colorInput, setColorInput] = useState(color || '#00634B');
  const [iconColorInput, setIconColorInput] = useState(iconColor || '#FFFFFF');
  // Local state for immediate preview update
  const [localIconName, setLocalIconName] = useState(iconName || '');

  // Sync localIconName with iconName prop when it changes (from parent)
  useEffect(() => {
    if (iconName !== undefined && iconName !== localIconName) {
      console.log(`IconColorSelector: Syncing localIconName from prop: "${iconName}"`);
      setLocalIconName(iconName);
    }
  }, [iconName, localIconName]);

  // Sync colorInput with color prop when it changes
  useEffect(() => {
    if (color) {
      setColorInput(color);
    }
  }, [color]);

  // Sync iconColorInput with iconColor prop when it changes
  useEffect(() => {
    if (iconColor) {
      setIconColorInput(iconColor);
    }
  }, [iconColor]);

  // Filter icons based on search - improved search with better matching
  const filteredIcons = useMemo(() => {
    // Ensure we have icons to work with
    if (ALL_ICONS.length === 0) {
      console.warn('IconColorSelector: ALL_ICONS is empty, using COMMON_ICONS as fallback');
      return COMMON_ICONS;
    }
    
    const searchTerm = iconSearch.trim();
    
    if (!searchTerm) {
      // When search is empty, show ALL icons (common first, then others)
      const common = COMMON_ICONS.filter(name => ALL_ICONS.includes(name));
      const others = ALL_ICONS.filter(name => !COMMON_ICONS.includes(name));
      const result = [...common, ...others];
      console.log(`IconColorSelector: Showing ${result.length} icons (${common.length} common, ${others.length} others)`);
      return result;
    }
    
    // When searching, filter and sort
    const query = searchTerm.toLowerCase();
    const queryWords = query.split(/\s+/).filter(w => w.length > 0);
    
    const matched = ALL_ICONS.filter(name => {
      const nameLower = name.toLowerCase();
      // Check if all query words are found in the icon name
      return queryWords.every(word => nameLower.includes(word));
    });
    
    // Sort results by relevance
    const sorted = matched.sort((a, b) => {
      const aLower = a.toLowerCase();
      const bLower = b.toLowerCase();
      
      // Prioritize exact matches
      if (aLower === query && bLower !== query) return -1;
      if (bLower === query && aLower !== query) return 1;
      
      // Prioritize starts with
      if (aLower.startsWith(query) && !bLower.startsWith(query)) return -1;
      if (bLower.startsWith(query) && !aLower.startsWith(query)) return 1;
      
      // Prioritize common icons
      const aIsCommon = COMMON_ICONS.includes(a);
      const bIsCommon = COMMON_ICONS.includes(b);
      if (aIsCommon && !bIsCommon) return -1;
      if (!aIsCommon && bIsCommon) return 1;
      
      return a.localeCompare(b);
    });
    
    console.log(`IconColorSelector: Search "${searchTerm}" found ${sorted.length} icons`);
    return sorted;
  }, [iconSearch]);

  // Get the current icon component - use localIconName for immediate updates
  const CurrentIcon = useMemo(() => {
    let iconToUse: any;
    const iconToDisplay = localIconName || iconName;
    
    console.log(`IconColorSelector: Looking up icon "${iconToDisplay}" (localIconName="${localIconName}", iconName="${iconName}")`);
    
    if (iconToDisplay && iconToDisplay.trim()) {
      // Try multiple lookup strategies
      let IconComponent: any = null;
      
      const iconKeys = Object.keys(LucideIcons);
      const searchLower = iconToDisplay.toLowerCase();
      
      // Strategy 1: Try exact match (base name) - use 'in' operator
      if (iconToDisplay in LucideIcons) {
        try {
          IconComponent = LucideIcons[iconToDisplay as keyof typeof LucideIcons];
          // React components can be functions or objects (forwardRef)
          if (IconComponent && (typeof IconComponent === 'function' || typeof IconComponent === 'object')) {
            console.log(`IconColorSelector: Found icon with exact match: "${iconToDisplay}" (type: ${typeof IconComponent})`);
            iconToUse = IconComponent as any;
            return iconToUse;
          }
        } catch (e) {
          console.warn(`IconColorSelector: Error accessing "${iconToDisplay}":`, e);
        }
      }
      
      // Strategy 2: Try with "Icon" suffix
      const iconWithSuffix = `${iconToDisplay}Icon`;
      if (iconWithSuffix in LucideIcons) {
        try {
          IconComponent = LucideIcons[iconWithSuffix as keyof typeof LucideIcons];
          if (IconComponent && (typeof IconComponent === 'function' || typeof IconComponent === 'object')) {
            console.log(`IconColorSelector: Found icon with "Icon" suffix: "${iconWithSuffix}" (type: ${typeof IconComponent})`);
            iconToUse = IconComponent as any;
            return iconToUse;
          }
        } catch (e) {
          console.warn(`IconColorSelector: Error accessing "${iconWithSuffix}":`, e);
        }
      }
      
      // Strategy 3: Case-insensitive exact match
      const foundKey = iconKeys.find(
        key => {
          try {
            const keyLower = key.toLowerCase();
            const matches = (keyLower === searchLower || keyLower === `${searchLower}icon`);
            if (matches) {
              const val = LucideIcons[key as keyof typeof LucideIcons];
              // Accept both functions and objects
              return val && (typeof val === 'function' || typeof val === 'object');
            }
            return false;
          } catch {
            return false;
          }
        }
      );
      
      if (foundKey) {
        try {
          IconComponent = LucideIcons[foundKey as keyof typeof LucideIcons];
          if (IconComponent && (typeof IconComponent === 'function' || typeof IconComponent === 'object')) {
            console.log(`IconColorSelector: Found icon with case-insensitive match: "${foundKey}" (type: ${typeof IconComponent})`);
            iconToUse = IconComponent as any;
            return iconToUse;
          }
        } catch (e) {
          console.warn(`IconColorSelector: Error accessing "${foundKey}":`, e);
        }
      }
      
      // Strategy 4: Search for keys that start with the icon name and end with "Icon"
      const startsWithMatch = iconKeys.find(
        key => {
          try {
            const keyLower = key.toLowerCase();
            // Check if key starts with search term and ends with "Icon"
            if (keyLower.startsWith(searchLower) && keyLower.endsWith('icon')) {
              const val = LucideIcons[key as keyof typeof LucideIcons];
              // Accept both functions and objects
              return val && (typeof val === 'function' || typeof val === 'object');
            }
            return false;
          } catch {
            return false;
          }
        }
      );
      
      if (startsWithMatch) {
        try {
          IconComponent = LucideIcons[startsWithMatch as keyof typeof LucideIcons];
          if (IconComponent && (typeof IconComponent === 'function' || typeof IconComponent === 'object')) {
            console.log(`IconColorSelector: Found icon with starts-with match: "${startsWithMatch}" for "${iconToDisplay}" (type: ${typeof IconComponent})`);
            if (typeof IconComponent === 'function') {
              iconToUse = IconComponent as LucideIcon;
            } else {
              iconToUse = IconComponent as any;
            }
            return iconToUse;
          }
        } catch (e) {
          console.warn(`IconColorSelector: Error accessing "${startsWithMatch}":`, e);
        }
      }
      
      // If still not found, log detailed error
      console.warn(`IconColorSelector: Icon "${iconToDisplay}" not found.`);
      console.warn(`IconColorSelector: Tried: "${iconToDisplay}", "${iconWithSuffix}"`);
      console.warn(`IconColorSelector: Total keys in LucideIcons: ${iconKeys.length}`);
      const similarKeys = iconKeys.filter(k => {
        const kLower = k.toLowerCase();
        return kLower.includes(searchLower) || (kLower.endsWith('icon') && kLower.slice(0, -4).includes(searchLower));
      }).slice(0, 15);
      console.warn(`IconColorSelector: Keys containing "${searchLower}":`, similarKeys);
      
      // Fallback to Building2
      iconToUse = LucideIcons.Building2 as LucideIcon;
    } else {
      // Default to Building2
      console.log('IconColorSelector: No icon specified, using Building2');
      iconToUse = LucideIcons.Building2 as LucideIcon;
    }
    
    // Ensure we have a valid icon - accept both functions and objects (React components)
    if (!iconToUse || (typeof iconToUse !== 'function' && typeof iconToUse !== 'object')) {
      console.error('IconColorSelector: Invalid icon component, falling back to Building2');
      // Try to get Building2 - it should exist
      if ('Building2' in LucideIcons) {
        const Building2Icon = LucideIcons.Building2 as any;
        if (Building2Icon) {
          iconToUse = Building2Icon;
        } else {
          // Last resort - use first available icon
          const firstKey = Object.keys(LucideIcons).find(k => {
            const val = LucideIcons[k as keyof typeof LucideIcons];
            return val && (typeof val === 'function' || typeof val === 'object');
          });
          if (firstKey) {
            iconToUse = LucideIcons[firstKey as keyof typeof LucideIcons] as any;
            console.warn(`IconColorSelector: Using fallback icon: "${firstKey}"`);
          }
        }
      }
    }
    
    return iconToUse;
  }, [localIconName, iconName]);

  // Handle icon selection
  const handleIconSelect = (selectedIconName: string) => {
    console.log(`IconColorSelector: Icon selected: "${selectedIconName}"`);
    
    // Verify the icon exists before setting it
    let iconToVerify = LucideIcons[selectedIconName as keyof typeof LucideIcons];
    if (!iconToVerify || typeof iconToVerify !== 'function') {
      // Try with Icon suffix
      iconToVerify = LucideIcons[`${selectedIconName}Icon` as keyof typeof LucideIcons];
      if (iconToVerify && typeof iconToVerify === 'function') {
        console.log(`IconColorSelector: Icon "${selectedIconName}" found as "${selectedIconName}Icon"`);
      } else {
        console.warn(`IconColorSelector: Selected icon "${selectedIconName}" not found in LucideIcons!`);
      }
    } else {
      console.log(`IconColorSelector: Icon "${selectedIconName}" verified in LucideIcons`);
    }
    
    // Update local state immediately for instant preview update
    setLocalIconName(selectedIconName);
    // Notify parent component
    onIconChange(selectedIconName);
    setShowIconPicker(false);
    setIconSearch('');
  };

  // Handle background color change
  const handleColorChange = (newColor: string) => {
    setColorInput(newColor);
    onColorChange(newColor);
  };

  // Handle icon color change
  const handleIconColorChange = (newIconColor: string) => {
    setIconColorInput(newIconColor);
    onIconColorChange(newIconColor);
  };

  // Preset colors (common brand colors from accountBrand.ts)
  const presetColors = [
    '#00634B', '#2E7D32', '#275680', '#0072C6', '#005B9F', '#00205B',
    '#0095D8', '#EA1C0A', '#FD951F', '#FFED00', '#E2001A', '#1D4276',
    '#0079DD', '#0057B8', '#E60000', '#003366', '#003E7E', '#0A1D3D',
    '#003B6F', '#003B71', '#004B87', '#E2231A', '#00008F', '#C9002B',
    '#0069B4', '#003087', '#0055A4', '#D71920', '#D82128', '#91C11E',
    '#FF6900', '#003B73', '#00A651', '#003A78', '#E31B23', '#007A33',
    '#004B8D', '#005A9C', '#111111', '#000000', '#F04624', '#005D9B',
    '#E0001B', '#F08A00', '#005691', '#00539F', '#0061A8', '#F07D00',
    '#0050AA', '#5A2D81', '#8A2BE2', '#007CC3', '#00A3E0', '#005EB8',
    '#E20074', '#FFC600'
  ];

  // Determine display values - use localIconName for immediate updates
  const displayIconName = localIconName || iconName || 'Building2';
  const displayColor = colorInput || color || '#00634B';
  const displayIconColor = iconColorInput || iconColor || '#FFFFFF';

  // Debug: Log what icon we're trying to render
  console.log(`IconColorSelector: Rendering preview with iconName="${localIconName || iconName}", CurrentIcon type:`, typeof CurrentIcon, 'CurrentIcon value:', CurrentIcon);
  
  // Create a renderable icon component
  const PreviewIconComponent = CurrentIcon && (typeof CurrentIcon === 'function' || typeof CurrentIcon === 'object') 
    ? CurrentIcon 
    : null;

  // Calculate preview colors with transparency (matching account navigation)
  const bgColorHex = displayColor.startsWith('#') ? displayColor : `#${displayColor}`;
  const iconColorHex = displayIconColor.startsWith('#') ? displayIconColor : `#${displayIconColor}`;
  const transparentBg = bgColorHex.length === 7 
    ? `rgba(${parseInt(bgColorHex.slice(1, 3), 16)}, ${parseInt(bgColorHex.slice(3, 5), 16)}, ${parseInt(bgColorHex.slice(5, 7), 16)}, 0.2)`
    : 'rgba(241, 245, 249, 0.2)';
  const badgeBg = iconColorHex.length === 7
    ? `rgba(${parseInt(iconColorHex.slice(1, 3), 16)}, ${parseInt(iconColorHex.slice(3, 5), 16)}, ${parseInt(iconColorHex.slice(5, 7), 16)}, 0.75)`
    : 'rgba(59, 130, 246, 0.75)';

  return (
    <div className="space-y-4">
      {/* Preview - Matching Account Navigation Appearance */}
      <div className="p-4 bg-apple-gray-50 rounded-lg border border-apple-gray-200">
        <div className="text-sm font-medium text-apple-gray-900 mb-3">
          Preview (as shown in account navigation)
        </div>
        <div className="flex items-center gap-4">
          <div className="relative flex-shrink-0">
            <div 
              className="p-2 rounded-lg transition-colors"
              style={{ 
                backgroundColor: transparentBg
              }}
            >
              {PreviewIconComponent ? (
                // Render the icon component - works for both function and object (forwardRef) components
                <PreviewIconComponent className="w-5 h-5" style={{ color: iconColorHex }} />
              ) : (
                // Fallback to Building2 if CurrentIcon is invalid
                (() => {
                  try {
                    const Building2Icon = LucideIcons.Building2 as any;
                    if (Building2Icon && (typeof Building2Icon === 'function' || typeof Building2Icon === 'object')) {
                      return <Building2Icon className="w-5 h-5" style={{ color: iconColorHex }} />;
                    }
                  } catch (e) {
                    console.warn('IconColorSelector: Error rendering Building2 fallback:', e);
                  }
                  return <div className="w-5 h-5 bg-apple-gray-300 rounded" title="Icon not available" />;
                })()
              )}
            </div>
            {/* Badge preview (matching NotesListPanel) */}
            <div 
              className="absolute -top-1 -right-1 text-[10px] font-bold rounded-full w-5 h-5 flex items-center justify-center text-white"
              style={{ 
                backgroundColor: badgeBg
              }}
            >
              5
            </div>
          </div>
          <div className="flex-1">
            <div className="text-xs text-apple-gray-500 space-y-1">
              <div>
                Icon: <span className="font-medium text-apple-gray-700">{displayIconName}</span>
              </div>
              <div>
                Background: <span className="font-medium text-apple-gray-700">{displayColor}</span> (20% opacity)
              </div>
              <div>
                Icon/Badge: <span className="font-medium text-apple-gray-700">{displayIconColor}</span> (75% opacity for badge)
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Icon Selector */}
      <div>
        <label className="block text-sm font-medium text-apple-gray-700 mb-2">
          Icon
        </label>
        <div className="relative">
          <button
            type="button"
            onClick={() => setShowIconPicker(!showIconPicker)}
            className="w-full px-3 py-2 text-left border border-apple-gray-200 rounded-lg bg-surface hover:border-apple-gray-300 focus:outline-none focus:ring-2 focus:ring-apple-blue-500 flex items-center justify-between"
          >
            <div className="flex items-center gap-2">
              {PreviewIconComponent ? (
                <PreviewIconComponent className="w-4 h-4 text-apple-gray-600" />
              ) : (
                <div className="w-4 h-4 bg-apple-gray-300 rounded" />
              )}
              <span className="text-sm text-apple-gray-900">
                {displayIconName || 'Select icon...'}
              </span>
            </div>
            <span className="text-xs text-apple-gray-500">
              {showIconPicker ? '▲' : '▼'}
            </span>
          </button>

          {showIconPicker && (
            <div className="absolute z-50 w-full mt-1 bg-surface border border-apple-gray-200 rounded-lg shadow-lg max-h-64 overflow-hidden flex flex-col">
              {/* Search */}
              <div className="p-2 border-b border-apple-gray-200">
                <div className="relative">
                  <Search className="absolute left-2 top-1/2 -translate-y-1/2 w-4 h-4 text-apple-gray-400" />
                  <input
                    type="text"
                    placeholder="Search icons..."
                    value={iconSearch}
                    onChange={(e) => setIconSearch(e.target.value)}
                    className="w-full pl-8 pr-8 py-1.5 text-sm border border-apple-gray-200 rounded focus:outline-none focus:ring-2 focus:ring-apple-blue-500"
                    autoFocus
                  />
                  {iconSearch && (
                    <button
                      onClick={() => setIconSearch('')}
                      className="absolute right-2 top-1/2 -translate-y-1/2 p-1 hover:bg-apple-gray-100 rounded"
                    >
                      <X className="w-3 h-3 text-apple-gray-400" />
                    </button>
                  )}
                </div>
              </div>

              {/* Icon Grid */}
              <div className="flex-1 overflow-y-auto p-2 min-h-[200px]">
                {filteredIcons.length === 0 ? (
                  <div className="text-center py-8 text-apple-gray-500 text-sm">
                    {iconSearch.trim() 
                      ? `No icons found matching "${iconSearch}". Try a different search term.`
                      : 'No icons available. This should not happen.'}
                  </div>
                ) : (
                  <>
                    <div className="grid grid-cols-6 gap-2">
                      {filteredIcons.slice(0, 150).map((iconNameItem) => {
                        // Try to get the icon - try base name first, then with "Icon" suffix
                        let Icon: any = null;
                        
                        // Try base name
                        if (iconNameItem in LucideIcons) {
                          Icon = LucideIcons[iconNameItem as keyof typeof LucideIcons];
                        }
                        
                        // Try with "Icon" suffix if base name didn't work
                        if (!Icon || (typeof Icon !== 'function' && typeof Icon !== 'object')) {
                          const iconWithSuffix = `${iconNameItem}Icon`;
                          if (iconWithSuffix in LucideIcons) {
                            Icon = LucideIcons[iconWithSuffix as keyof typeof LucideIcons];
                          }
                        }
                        
                        // Accept both functions and objects (React components)
                        if (!Icon || (typeof Icon !== 'function' && typeof Icon !== 'object')) {
                          console.warn(`IconColorSelector: Icon "${iconNameItem}" not found in LucideIcons (tried both "${iconNameItem}" and "${iconNameItem}Icon")`);
                          return null;
                        }
                        
                        const isSelected = iconNameItem === (localIconName || iconName);
                        
                        return (
                          <button
                            key={iconNameItem}
                            type="button"
                            onClick={() => handleIconSelect(iconNameItem)}
                            className={`p-2 rounded-lg border transition-colors flex items-center justify-center ${
                              isSelected
                                ? 'border-apple-blue-500 bg-apple-blue-50 ring-2 ring-apple-blue-300'
                                : 'border-apple-gray-200 hover:border-apple-gray-300 hover:bg-apple-gray-50'
                            }`}
                            title={iconNameItem}
                          >
                            <Icon className={`w-5 h-5 ${isSelected ? 'text-apple-blue-600' : 'text-apple-gray-700'}`} />
                          </button>
                        );
                      })}
                    </div>
                    {filteredIcons.length > 150 && (
                      <div className="text-xs text-apple-gray-500 text-center py-2">
                        Showing first 150 of {filteredIcons.length} results. {iconSearch.trim() && 'Refine your search to see more.'}
                      </div>
                    )}
                    {iconSearch.trim() && (
                      <div className="text-xs text-apple-gray-500 text-center py-2 border-t border-apple-gray-200 pt-2 mt-2">
                        Found {filteredIcons.length} icon{filteredIcons.length !== 1 ? 's' : ''} matching "{iconSearch}"
                      </div>
                    )}
                    {!iconSearch.trim() && (
                      <div className="text-xs text-apple-gray-500 text-center py-2 border-t border-apple-gray-200 pt-2 mt-2">
                        Showing {Math.min(150, filteredIcons.length)} of {filteredIcons.length} available icons. Type to search.
                      </div>
                    )}
                  </>
                )}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Background Color Selector */}
      <div>
        <label className="block text-sm font-medium text-apple-gray-700 mb-2">
          Background Color
        </label>
        <div className="space-y-2">
          {/* Hex Input */}
          <div className="flex items-center gap-2">
            <input
              type="color"
              value={colorInput || '#00634B'}
              onChange={(e) => handleColorChange(e.target.value)}
              className="w-12 h-10 border border-apple-gray-200 rounded cursor-pointer"
            />
            <input
              type="text"
              value={colorInput || '#00634B'}
              onChange={(e) => {
                const value = e.target.value;
                if (/^#[0-9A-Fa-f]{0,6}$/.test(value) || value === '') {
                  handleColorChange(value);
                }
              }}
              placeholder="#00634B"
              className="flex-1 px-3 py-2 text-sm border border-apple-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-apple-blue-500"
            />
          </div>

          {/* Preset Colors */}
          <div>
            <div className="text-xs text-apple-gray-500 mb-1">Preset colors</div>
            <div className="flex flex-wrap gap-1">
              {presetColors.map((presetColor) => (
                <button
                  key={presetColor}
                  type="button"
                  onClick={() => handleColorChange(presetColor)}
                  className={`w-8 h-8 rounded border-2 transition-all ${
                    colorInput === presetColor
                      ? 'border-apple-gray-900 scale-110'
                      : 'border-apple-gray-200 hover:border-apple-gray-400'
                  }`}
                  style={{ backgroundColor: presetColor }}
                  title={presetColor}
                />
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* Icon Color Selector */}
      <div>
        <label className="block text-sm font-medium text-apple-gray-700 mb-2">
          Icon Color
        </label>
        <div className="space-y-2">
          {/* Hex Input */}
          <div className="flex items-center gap-2">
            <input
              type="color"
              value={iconColorInput || '#FFFFFF'}
              onChange={(e) => handleIconColorChange(e.target.value)}
              className="w-12 h-10 border border-apple-gray-200 rounded cursor-pointer"
            />
            <input
              type="text"
              value={iconColorInput || '#FFFFFF'}
              onChange={(e) => {
                const value = e.target.value;
                if (/^#[0-9A-Fa-f]{0,6}$/.test(value) || value === '') {
                  handleIconColorChange(value);
                }
              }}
              placeholder="#FFFFFF"
              className="flex-1 px-3 py-2 text-sm border border-apple-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-apple-blue-500"
            />
          </div>

          {/* Preset Colors for Icon */}
          <div>
            <div className="text-xs text-apple-gray-500 mb-1">Preset colors</div>
            <div className="flex flex-wrap gap-1">
              {presetColors.map((presetColor) => (
                <button
                  key={`icon-${presetColor}`}
                  type="button"
                  onClick={() => handleIconColorChange(presetColor)}
                  className={`w-8 h-8 rounded border-2 transition-all ${
                    iconColorInput === presetColor
                      ? 'border-apple-gray-900 scale-110'
                      : 'border-apple-gray-200 hover:border-apple-gray-400'
                  }`}
                  style={{ backgroundColor: presetColor }}
                  title={presetColor}
                />
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

export default IconColorSelector;
