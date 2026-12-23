/**
 * Date Range Picker Component with Calendar View
 * ==============================================
 * A popup date picker with calendar interface for selecting date ranges.
 * Users click first date, then second date to select a range (like flight booking).
 * 
 * Features:
 * - Calendar view with range selection
 * - Preset buttons for quick selection
 * - Visual range highlighting
 * - Date validation
 */
import React, { useState } from 'react';
import { Calendar, X } from 'lucide-react';
import { DayPicker, DateRange } from 'react-day-picker';
import { format } from 'date-fns';
import 'react-day-picker/dist/style.css';
import { useEscapeClose } from '../../hooks/useDialogClose';

export type DateRangePreset = 'this_week' | 'last_week' | 'this_month' | 'this_year' | 'all' | 'custom';

export interface CustomDateRange {
  start: string | null; // ISO format: YYYY-MM-DD
  end: string | null;   // ISO format: YYYY-MM-DD
}

interface DateRangePickerProps {
  selectedPreset: DateRangePreset;
  customRange: CustomDateRange;
  onApply: (preset: DateRangePreset, customRange: CustomDateRange) => void;
  onClose: () => void;
}

export const DateRangePicker: React.FC<DateRangePickerProps> = ({
  selectedPreset,
  customRange,
  onApply,
  onClose,
}) => {
  useEscapeClose(onClose);
  const [localPreset, setLocalPreset] = useState<DateRangePreset>(selectedPreset);
  
  // Convert string dates to Date objects for DayPicker
  const initialRange: DateRange | undefined = customRange.start && customRange.end
    ? { from: new Date(customRange.start), to: new Date(customRange.end) }
    : undefined;
  
  const [selectedRange, setSelectedRange] = useState<DateRange | undefined>(initialRange);

  // Preset options
  const presets: { value: DateRangePreset; label: string }[] = [
    { value: 'this_week', label: 'This Week' },
    { value: 'last_week', label: 'Last Week' },
    { value: 'this_month', label: 'This Month' },
    { value: 'this_year', label: 'This Year' },
    { value: 'all', label: 'All Time' },
  ];

  const handlePresetClick = (preset: DateRangePreset) => {
    setLocalPreset(preset);
    if (preset !== 'custom') {
      // Calculate and show the date range for the preset in the calendar
      const today = new Date();
      let startDate: Date;
      let endDate: Date;
      
      switch (preset) {
        case 'this_week':
          // ISO 8601: Week starts on Monday (German standard)
          const dayOfWeek = today.getDay();
          const daysFromMonday = dayOfWeek === 0 ? 6 : dayOfWeek - 1;
          startDate = new Date(today);
          startDate.setDate(startDate.getDate() - daysFromMonday);
          endDate = new Date(startDate);
          endDate.setDate(endDate.getDate() + 6);
          break;
        case 'last_week':
          // ISO 8601: Last week Monday to Sunday
          // First, find this week's Monday
          const todayDayOfWeek = today.getDay();
          const daysFromThisMonday = todayDayOfWeek === 0 ? 6 : todayDayOfWeek - 1;
          const thisWeekMonday = new Date(today);
          thisWeekMonday.setDate(thisWeekMonday.getDate() - daysFromThisMonday);
          // Then go back 7 days to get last week's Monday
          startDate = new Date(thisWeekMonday);
          startDate.setDate(startDate.getDate() - 7);
          // Last week's Sunday is 6 days after last week's Monday
          endDate = new Date(startDate);
          endDate.setDate(endDate.getDate() + 6);
          break;
        case 'this_month':
          startDate = new Date(today.getFullYear(), today.getMonth(), 1);
          endDate = new Date(today.getFullYear(), today.getMonth() + 1, 0);
          break;
        case 'this_year':
          startDate = new Date(today.getFullYear(), 0, 1);
          endDate = new Date(today.getFullYear(), 11, 31);
          break;
        case 'all':
        default:
          startDate = new Date(2020, 0, 1);
          endDate = new Date(today);
          break;
      }
      
      // Set the calculated range in the calendar
      setSelectedRange({ from: startDate, to: endDate });
    }
  };

  const handleRangeSelect = (range: DateRange | undefined) => {
    setSelectedRange(range);
    if (range?.from || range?.to) {
      setLocalPreset('custom');
    }
  };

  const handleApply = () => {
    if (localPreset === 'custom') {
      if (!selectedRange?.from || !selectedRange?.to) {
        return; // Don't apply if range is incomplete
      }
      const startDate = format(selectedRange.from, 'yyyy-MM-dd');
      const endDate = format(selectedRange.to, 'yyyy-MM-dd');
      onApply('custom', { start: startDate, end: endDate });
    } else {
      onApply(localPreset, { start: null, end: null });
    }
    onClose();
  };

  const handleCancel = () => {
    onClose();
  };

  const isApplyDisabled = localPreset === 'custom' && (!selectedRange?.from || !selectedRange?.to);

  return (
    <>
      {/* Backdrop */}
      <div role="presentation"
        className="fixed inset-0 bg-black bg-opacity-25 z-40 bx-scrim"
        onClick={handleCancel}
      />
      
      {/* Popup */}
      <div className="bx-dialog bx-daterange fixed left-1/2 top-1/2 transform -translate-x-1/2 -translate-y-1/2 z-50 bg-surface rounded-xl shadow-2xl border border-apple-gray-200 flex flex-col max-w-4xl">
        {/* Header */}
        <div className="px-6 py-4 border-b border-apple-gray-200">
          <div className="flex items-center justify-between">
            <h4 className="text-lg font-semibold text-apple-gray-900 flex items-center gap-2">
              <Calendar className="w-5 h-5" />
              Select Time Period
            </h4>
            <button
              onClick={handleCancel}
              className="text-apple-gray-500 hover:text-apple-gray-700 transition-colors"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Content */}
        <div className="bx-daterange-body flex">
          {/* Left Side - Presets */}
          <div className="w-48 p-4 border-r border-apple-gray-200 bg-apple-gray-50">
            <label className="block text-xs font-semibold text-apple-gray-700 mb-3 uppercase tracking-wide">
              Quick Select
            </label>
            <div className="space-y-1">
              {presets.map((preset) => (
                <button
                  key={preset.value}
                  onClick={() => handlePresetClick(preset.value)}
                  className={`w-full text-left px-3 py-2 rounded-lg text-sm font-medium transition-colors ${
                    localPreset === preset.value
                      ? 'bg-primary text-white shadow-sm'
                      : 'text-apple-gray-700 hover:bg-apple-gray-200'
                  }`}
                >
                  {preset.label}
                </button>
              ))}
            </div>
            
            <div className="mt-6 pt-4 border-t border-apple-gray-300">
              <button
                onClick={() => handlePresetClick('custom')}
                className={`w-full text-left px-3 py-2 rounded-lg text-sm font-medium transition-colors ${
                  localPreset === 'custom'
                    ? 'bg-primary text-white shadow-sm'
                    : 'text-apple-gray-700 hover:bg-apple-gray-200'
                }`}
              >
                Custom Range
              </button>
            </div>
          </div>

          {/* Right Side - Calendar */}
          <div className="p-6">
            <div className="mb-4">
              <p className="text-sm text-apple-gray-600">
                {selectedRange?.from ? (
                  selectedRange.to ? (
                    <>
                      <span className="font-semibold text-apple-gray-900">
                        {format(selectedRange.from, 'MMM dd, yyyy')}
                      </span>
                      {' → '}
                      <span className="font-semibold text-apple-gray-900">
                        {format(selectedRange.to, 'MMM dd, yyyy')}
                      </span>
                    </>
                  ) : (
                    <>
                      <span className="font-semibold text-apple-gray-900">
                        {format(selectedRange.from, 'MMM dd, yyyy')}
                      </span>
                      {' → Select end date'}
                    </>
                  )
                ) : localPreset === 'custom' ? (
                  'Click a start date, then click an end date'
                ) : (
                  'Select a preset or choose custom dates from the calendar'
                )}
              </p>
            </div>

            {/* Calendar Component */}
            <div className="date-range-picker-calendar">
              <DayPicker
                mode="range"
                selected={selectedRange}
                onSelect={handleRangeSelect}
                numberOfMonths={2}
                disabled={{ after: new Date() }}
                weekStartsOn={1}
              />
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="flex-none px-6 py-4 border-t border-apple-gray-200 flex justify-end gap-3 bg-apple-gray-50">
          <button
            onClick={handleCancel}
            className="px-5 py-2 bg-surface border border-apple-gray-300 text-apple-gray-700 rounded-lg hover:bg-apple-gray-50 transition-colors text-sm font-medium"
          >
            Cancel
          </button>
          <button
            onClick={handleApply}
            disabled={isApplyDisabled}
            className="px-5 py-2 bg-primary text-white rounded-lg hover:bg-primary-hover transition-colors text-sm font-medium disabled:opacity-50 disabled:cursor-not-allowed shadow-sm"
          >
            Apply
          </button>
        </div>
      </div>
    </>
  );
};

/**
 * Helper function to format date range for display
 */
export const formatDateRangeDisplay = (
  preset: DateRangePreset,
  customRange: CustomDateRange
): string => {
  // If we have actual dates in customRange, show them regardless of preset
  if (customRange.start && customRange.end) {
    // Append time to prevent timezone conversion issues
    const start = new Date(customRange.start + 'T00:00:00');
    const end = new Date(customRange.end + 'T23:59:59');
    
    const formatDate = (date: Date) => {
      return format(date, 'MMM d, yyyy');
    };
    
    return `${formatDate(start)} - ${formatDate(end)}`;
  }
  
  // Fallback to preset labels if no dates available
  const presetLabels: Record<DateRangePreset, string> = {
    'this_week': 'This Week',
    'last_week': 'Last Week',
    'this_month': 'This Month',
    'this_year': 'This Year',
    'all': 'All Time',
    'custom': 'Custom Range',
  };
  
  return presetLabels[preset] || 'All Time';
};