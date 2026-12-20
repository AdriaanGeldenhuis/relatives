package za.co.relatives.app.tracking

/**
 * Triggers (geofence, driving, movement) that reach the service before it is sampling. They are
 * merged into one record and run when sampling begins: a boundary capture first, then driving,
 * which already counts as movement.
 */
internal data class PendingTrigger(
    val boundary: Boolean = false,
    val driving: Boolean = false,
    val movement: Boolean = false,
) {
    enum class Action { BOUNDARY, DRIVING, MOVEMENT }

    fun merge(other: PendingTrigger) = PendingTrigger(
        boundary = boundary || other.boundary,
        driving = driving || other.driving,
        movement = movement || other.movement,
    )

    fun actions(): List<Action> = buildList {
        if (boundary) add(Action.BOUNDARY)
        if (driving) add(Action.DRIVING) else if (movement) add(Action.MOVEMENT)
    }

    companion object {
        val NONE = PendingTrigger()
    }
}
