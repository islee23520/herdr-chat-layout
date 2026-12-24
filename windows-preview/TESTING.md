# Windows preview smoke test

Use a disposable chat draft. Do not send it. Install with `python -B install.py --windows-preview`
and switch to the chat layout. Ensure the same HC terminals remain visible.

1. Open Preview beside Attach. Load a PNG with spaces in its path. Check the actual
   dimensions, mark it, undo and clear. Draw again. Add a note, choose Add to draft
   and save to a new PNG. Inspect both thumbnails and the note in the unsent draft.
2. Open a local H.264 MP4 from a video card. Seek beyond the first keyframe,
   play, press Pen and mark the frozen frame. Verify the annotation and mask match
   the same frame and the draft includes the timestamp. Repeat playback with WebM.
3. Open a loopback page. Interact with its controls, refresh and toggle panel width.
   Try an unsupported scheme. Check it stays blocked. Open a trusted local HTML file
   and verify the confirmation prompt.
4. Load an animated GLB, a glTF with sibling BIN and an FBX. Check orbit, fit, UV,
   normals, wireframe, clip switching, scrubbing and speed. Change the model file
   while in a preset view and confirm the angle and surface mode survive.
5. Switch sessions before saving. No attachment should be inserted into the new session.
   Close the preview and verify the terminal continues. Check a normal install without
   the flag has no Preview button and still supports the default image viewer.

6. Click a poster with another message above it. Check playback starts muted.
   Scroll until the video crosses the composer boundary, then completely out
   of view. Check clipping and pause, scroll back and resume. Leave a preview
   open for more than 10 minutes and verify seeking and saving still work.
7. Open a local Markdown file including a table, task list, relative PNG, fenced
   code block and raw script. Check the outline, source toggle and copy button.
   Script text must not execute. Check horizontal tabs and the session actions menu.
