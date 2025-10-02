import LocalDatabase from "../communication/LocalDatabase";
import {SentryPlatform} from "./SentryPlatform";

export class Sentry {
    constructor(viewer) {
        this.viewer = viewer;
        this.scene = this.viewer.scene;
        this.platforms = {};

        let connection_db = new LocalDatabase('sentry_connections');
        connection_db.subscribe(new_connection_list => {
            for(let connection of new_connection_list.connections) {
                if (!(connection in this.platforms)) {
                    this.platforms[connection] = new SentryPlatform('ws://' + connection, this.viewer);
                }
            }
            for (let connection in this.platforms) {
                if (!(connection in new_connection_list.connections)) {
                    delete this.platforms[connection];
                }
            }
        });
    }

    shouldComponentUpdate() {
        return false;
    }

    render() {
        return null;
    }
}

export default Sentry;
