/**
 * Helpers for Leads Management pagination and total count display.
 */

export function formatLeadCountLabel({ totalCount = 0, loading = false, loadedCount = 0, upgraded = false }) {
    const safeTotal = Number.isFinite(totalCount) ? Math.max(0, totalCount) : 0;
    if (upgraded) {
        return `${safeTotal.toLocaleString()} leads found`;
    }
    if (loading && loadedCount === 0) {
        return '—';
    }
    return safeTotal.toLocaleString();
}

export function mergePaginatedLeads(prevLeads = [], nextItems = [], isAppend = false) {
    const list = isAppend ? [...prevLeads, ...nextItems] : nextItems;
    const unique = [];
    const seen = new Set();
    for (const item of list) {
        if (item && !seen.has(item.id)) {
            seen.add(item.id);
            unique.push(item);
        }
    }
    return unique;
}

export function computeHasMore(currentOffset = 0, loadedPageSize = 0, totalCount = 0) {
    if (loadedPageSize <= 0) return false;
    return (currentOffset + loadedPageSize) < (totalCount || 0);
}

export function getPaginationState({ offset = 0, limit = 50, totalCount = 0 }) {
    const safeLimit = Number.isFinite(limit) && limit > 0 ? limit : 50;
    const safeTotal = Number.isFinite(totalCount) && totalCount > 0 ? totalCount : 0;
    if (safeTotal === 0) {
        return {
            currentPage: 0,
            totalPages: 0,
            label: '0 / 0',
        };
    }
    const totalPages = Math.ceil(safeTotal / safeLimit);
    const safeOffset = Number.isFinite(offset) && offset > 0 ? offset : 0;
    const currentPage = Math.min(totalPages, Math.max(1, Math.floor(safeOffset / safeLimit) + 1));
    return {
        currentPage,
        totalPages,
        label: `${currentPage} / ${totalPages}`,
    };
}

