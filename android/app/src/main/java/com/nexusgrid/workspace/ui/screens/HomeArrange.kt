package com.nexusgrid.workspace.ui.screens

import org.json.JSONArray
import org.json.JSONObject

/*
 * Movable Home cards (native). Same model as the web Home (frontend/src/next/HomeArrange.tsx): a layout is two ordered id lists,
 * {left, right}; on a phone they read as one list, left then right. A person's own layout lives in /api/me prefs.home_layout,
 * the company default (set by a manager) in /api/me home_layout_default. Native-only cards (the KPI grid) are kept in the lists
 * too; the web simply ignores ids it does not know, and new cards land in their built-in place.
 */
data class HomeLayout(val left: List<String>, val right: List<String>) {
    val all get() = left + right
    fun json(): JSONObject = JSONObject().put("left", JSONArray(left)).put("right", JSONArray(right))

    companion object {
        fun parse(o: JSONObject?): HomeLayout? {
            val l = o?.optJSONArray("left") ?: return null; val r = o.optJSONArray("right") ?: return null
            return HomeLayout((0 until l.length()).map { l.optString(it) }, (0 until r.length()).map { r.optString(it) })
        }
    }
}

/** The built-in order: ids with their default column, in the web's order. Native-only ids sit where they show on the phone. */
val HOME_BUILTIN = HomeLayout(
    left = listOf("kpis", "wf", "trips", "studio3d", "alerts", "requests", "your-day", "my-tasks", "desk"),
    right = listOf("now-playing", "focus-notes", "pulse", "consoles", "dept", "personal", "switches", "tools", "quick-links", "kpi", "speed"),
)

/** saved → complete: duplicates dropped, missing built-in ids inserted next to their built-in neighbour; unknown ids kept (the web may know them). */
fun normaliseHome(saved: HomeLayout?): HomeLayout {
    if (saved == null) return HOME_BUILTIN
    val seen = HashSet<String>()
    val left = saved.left.filter { it.isNotBlank() && seen.add(it) }.toMutableList()
    val right = saved.right.filter { it.isNotBlank() && seen.add(it) }.toMutableList()
    for ((col, ids) in listOf(left to HOME_BUILTIN.left, right to HOME_BUILTIN.right)) {
        ids.forEachIndexed { i, id ->
            if (id in seen) return@forEachIndexed
            seen.add(id)
            val prev = ids.take(i).lastOrNull { it in col }
            col.add(if (prev == null) 0 else col.indexOf(prev) + 1, id)
        }
    }
    return HomeLayout(left, right)
}

/**
 * The phone shows only some cards (`visibleOrder`, in the new order the person chose). Put them back into the full layout:
 * hidden cards keep their places, visible ones fill the visible places in the new order, and the column boundary stays where
 * it was, so a card moved above it becomes a left-column card on the web.
 */
fun applyVisibleOrder(full: HomeLayout, visibleOrder: List<String>): HomeLayout {
    val seq = full.all.toMutableList(); val vis = visibleOrder.toSet(); var k = 0
    for (i in seq.indices) if (seq[i] in vis) seq[i] = visibleOrder[k++]
    return HomeLayout(seq.take(full.left.size), seq.drop(full.left.size))
}
