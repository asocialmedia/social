export { SpotlightModal } from "./components/spotlight-modal";
export { useSearchStore } from "./state/search-store";
export {
  type SearchUserResult,
  type SearchPostResult,
  type SearchCommunityResult,
  type SpotlightResponse,
  type SearchSuggestion,
  buildSpotlightPath,
  buildSuggestionsPath,
  parseSpotlightResponse,
  fetchSpotlight,
  fetchSearchSuggestions,
  fetchSearchHistoryRaw,
  recordSearchQuery,
  recordSearchUser,
  recordSearchPost,
  removeSearchHistoryItem,
  clearSearchHistory,
} from "./lib/search-api";
export {
  type HistoryUser,
  type HistoryPost,
  type SearchHistoryItem,
  parseHistoryItem,
  parseSearchHistory,
  historyItemKey,
  historyItemLabel,
  formatSearchTime,
} from "./lib/search-history";
