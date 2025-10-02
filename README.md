

## Project structure

- index.html # Base html where everything is injected into Cesium layer on #cesiumContainer and button_overlay in #gui
- main.js # Starting point for all javascript (called from index.html script tag)
- package.json is javascript dependencies
- node_modules is where all dependencies are put into
- pyproject.toml # Python dependencies
- .venv #Python dependencies install folder and environment (start with `source .venv/bin/activate`)
- vite.config.js # Javascript development server settings.
- old_landxgui_files # Files from old cesium gui for referance


### src

- button_overlay Html GUI with buttons that is overlayed ontop of cesium gui.
- cesium_layer Where all cesium rendering code is.
- input_mapping Files for mapping both keyboard shortcuts and register button presses
- server_communication is files for websocket/webtransport/webrtc communication

### Button overlay

In **button_overlay_main.js** we initialize the left main toolbar and you can register new tools with a call:

    toolbar.register(button_text, button_svg, relative_html_file_path, relative_js_file_path);

Buttons in the button overlay should use the input mapping to register new button clicks e.g.:

    input_mapping.register_event(html_button_event_lister, "button_event_name");

### Input mapping

Here you have an input mapping service, where you can register events or hook callbacks to events.
When registering events you pass inn a subscribable object, i.e. (you can call subscribe with a callback on it).
You can also add an optional event_transform, that transforms data passed through the callback.
Finally, you register an event name, that are used to match it with subscribers. We provide a default map, but this can be overriden.

    input_mapping.register_event(subscribable_event, "event_name", event_transform);

The input_mapping can also register actions:

    input_mapping.register_action("action_name", action_callback);

example:

input_mapping.register_event(Subscribable(cesium_viewer.selectedEntityChanged.addEventListener), "cesium_object_selected", event_transform);
input_mapping.register_action("track_selection_print", (event) => {if (event.type == "track") console.log("Selected track: " + event);});
input_mapping.override_mapping("cesium_object_selected", "track_selection_print");

### Server communication
Here we can find connections like WebsocketConnection.

WebsocketConnection try to connect to a websocket ip repeatedly until it is connected, and try to reconnect if disconnected.
You can subscribe to messages of a given type with:

    let ws_conn = WebsocketConnection('ws:localhost:8001', should_parse_json);
    ws_conn.subscribe(callback_function, "message_type_name");

or all messages with:

    ws_conn.subscribe(callback_function);

the messages must have a field named "type", and subscribing to "message_type_name", means that you get messages where

{
    "type": "message_type_name"
}

### Cesium layer
Here the code for rendering different cesium elements are.

The constructore takes the cesium viewer object and neccessary communication channels.

And they have a method start_rendering() that enables those object, and stop_rendering, that removes the objects.

## Python tools

- record_sentry_ws_messages.py # Connects to sentry websocket given an ip and port (default localhost:8001) and dumps them all to new folder with a parquet file for each message type.
- play_sentry_ws_messages.py # Sends out the recorded messages either with the same time interval as they where recorded or with a time multiplier (float), It also accepts a websocket message to set a specific time and speed.
- simulate_ws_messages.py # Sends out simple prerecorded tracks