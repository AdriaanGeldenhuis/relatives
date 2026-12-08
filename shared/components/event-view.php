<?php
/**
 * Shared event view. Schedule and Calendar open an event here (like a note in Notes):
 * details, a checklist that can be ticked, linked notes and every action for the event.
 * Behaviour: /shared/js/event-view.js. Styles: /schedule/css/schedule.css.
 */
?>
<dialog id="eventViewer" class="planner-modal event-viewer" aria-labelledby="eventViewerTitle">
    <div class="modal-content">
        <header class="modal-header event-viewer-header">
            <div class="event-viewer-heading">
                <p class="event-viewer-chips" id="eventViewerChips"></p>
                <h2 id="eventViewerTitle" tabindex="-1"></h2>
            </div>
            <button type="button" class="modal-close" aria-label="Close event" data-viewer-close>&times;</button>
        </header>
        <div class="modal-body event-viewer-body">
            <dl class="event-viewer-details" id="eventViewerDetails"></dl>
            <p class="event-viewer-notes" id="eventViewerNotes" hidden></p>
            <section class="event-viewer-checklist" id="eventViewerChecklist" aria-labelledby="eventViewerChecklistHeading" hidden>
                <div class="event-viewer-section-head">
                    <h3 id="eventViewerChecklistHeading">Checklist</h3>
                    <span id="eventViewerChecklistCount"></span>
                </div>
                <progress id="eventViewerChecklistProgress" value="0" max="1" aria-label="Checklist progress"></progress>
                <ul class="event-checklist" id="eventViewerChecklistItems"></ul>
                <p class="event-viewer-all-done" id="eventViewerAllDone" hidden>
                    Every step is done.
                    <button type="button" class="planner-link" data-viewer-action="complete">Mark the event complete</button>
                </p>
            </section>
            <section class="event-viewer-related" aria-labelledby="eventViewerRelatedHeading">
                <h3 id="eventViewerRelatedHeading">Linked notes</h3>
                <div id="eventViewerNoteLinks"></div>
                <div class="event-viewer-related-actions">
                    <a class="planner-control" id="eventViewerNewNote">New linked note</a>
                    <form id="eventViewerLinkForm" hidden>
                        <label><span class="planner-sr-only">Choose a note to link</span><select id="eventViewerNoteChoice" class="form-control" required></select></label>
                        <button type="submit" class="planner-control">Link note</button>
                    </form>
                </div>
            </section>
            <p class="event-viewer-notice" id="eventViewerNotice" role="status" hidden></p>
        </div>
        <footer class="event-viewer-footer">
            <div class="event-viewer-primary">
                <button type="button" class="btn btn-secondary" id="eventViewerComplete" data-viewer-action="complete">Mark complete</button>
                <button type="button" class="btn btn-secondary" id="eventViewerFocus" data-viewer-action="focus" hidden>Start focus</button>
                <button type="button" class="btn btn-primary" id="eventViewerEdit" data-viewer-action="edit">Edit event</button>
            </div>
            <div class="event-viewer-more">
                <button type="button" class="planner-control" data-viewer-action="duplicate">Duplicate</button>
                <button type="button" class="planner-control" id="eventViewerShare" data-viewer-action="share">Share</button>
                <a class="planner-control" id="eventViewerElsewhere"></a>
                <button type="button" class="planner-control planner-danger" id="eventViewerDelete" data-viewer-action="delete">Delete</button>
            </div>
        </footer>
    </div>
</dialog>
