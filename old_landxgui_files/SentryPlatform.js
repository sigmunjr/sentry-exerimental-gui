import * as Cesium from 'cesium';
import {Cartesian3, Cartographic, HeadingPitchRoll, JulianDate, Matrix3, Matrix4, Quaternion, Transforms} from 'cesium';
import WebsocketConnection from "../communication/WebsocketConnection";
import person from '../assets/person_hostile.svg';
import clutter from '../assets/clutter.svg';
import airplane from '../assets/airplane.svg';
import bird from '../assets/bird.svg';
import boat from '../assets/boat.svg';
import car from '../assets/car.svg';
import helicopter from '../assets/helicopter.svg';
import uav from '../assets/uav.svg';
import LocalDatabase from "../communication/LocalDatabase";
import CommunicationLink from "../communication/CommunicationLink";
import SensorPlatform from "../assets/sensor_platform.svg";
import RadarFoVDrawer from "../map-utils/RadarFoVDrawer";
import {store} from "../state/Store";
import {combineLatest, from, Subject} from 'rxjs';
import {map, switchAll, tap} from "rxjs/operators";
// import {ShaderProgram} from 'cesium'

const unit_scale_scratch = new Cartesian3(1, 1, 1);
const ENU_from_NED = new Matrix3(0, 1, 0, 1, 0, 0, 0, 0, -1);
const NED_from_ENU = Matrix3.inverse(ENU_from_NED, new Matrix3());

const TRACKER_HEIGHT = 0;

const default_radar_fov = {
    position: Cartographic.toCartesian(new Cartographic(11.411858, 61.176651, 0)),
    min_range: 10,
    max_range: 500,
    horizontal_fov: 70,
    vertical_fov: 30,
}

export class SentryPlatform {
    is_calibrating = false;
    tracker_location_sub = new Subject()
    terrain_sub = new Subject()
    tracker_height = 0;
    tracker_location;
    platform_entity;
    tracks = {};
    camera = {};
    name = "Sentry"
    radar_detections_points = new Cesium.PointPrimitiveCollection({
        blendOption: Cesium.BlendOption.TRANSLUCENT
    });
    platforms = {};
    show_sqh = false;
    send_pos_to_sentry = false;
    sqh = {
        entity: undefined,
        position: undefined,
        orientation: undefined
    }
    svg_map = {
        0: airplane,
        1: bird,
        2: boat,
        3: car,
        4: clutter,
        5: helicopter,
        6: person,
        7: uav
    }
    debug_poses = {};
    sterams = [];
    calibration = {};

    constructor(url, viewer) {
        this.viewer = viewer;
        this.scene = viewer.scene;
        // this.swapGlobeShader();
        this.websocket = new WebsocketConnection(url, false, false);
        // this.radar_client_websocket = new WebsocketConnection("ws://192.168.5.4:8765");//todo @sirol: fjern hardkoding
        // this.radar_client_websocket.subscribe('radar_offset', msg => this.handleRadarOffset(msg));
        this.url = url;
        this.radarFOV_actual = {};//new RadarFoVDrawer(default_radar_fov, Cesium.Color.PURPLE.withAlpha(0.1))
        this.panorama_frustum = new Cesium.PerspectiveFrustum({
            fov: Cesium.Math.toRadians(60),
            aspectRatio: 160. / 40.,
            near: 1.0,
            far: 10000.0
        });
        this.radar_detections_subscription = null;
        this.radar_detection_type = 'none';

        CommunicationLink.subscribe("SentryMSG", (msg) => {
            if (msg.type === "Calibration" && !!this.camera.primitive && !!this.streams && !!this.streams.url) {
                this.startCalibration()
            }
            this.websocket.send(msg);
        });

        CommunicationLink.subscribe("Calibration", (msg) => {
            this.calibration = {...this.calibration, ...msg}
        });

        CommunicationLink.subscribe("external_radar_range", (msg) => {
            this.radar_client_websocket.send({type: 'change_radar_offset', offset_in_meters: msg.range});
        });

        this.options_db = new LocalDatabase('settings');
        this.options_db.subscribe(options => {
            this.show_sqh = options.show_sqh;
            if (!!this.sqh.entity) {
                this.sqh.entity.show = options.show_sqh;
            }

            this.send_pos_to_sentry = options.send_pos_to_sentry;
            if (options.radar_detections !== this.radar_detection_type) {
                if (!!this.radar_detections_subscription) {
                    this.radar_detections_subscription.unsubscribe();
                }
                switch (options.radar_detections) {
                    case '2D':
                        this.radar_detections_subscription = this.websocket.subscribe(
                            'RadarDetections',
                            msg => this.radarDetections2D(msg)
                        );
                        this.radar_detection_type = options.radar_detections;
                        break;
                    case '3D':
                        this.radar_detections_subscription = this.websocket.subscribe(
                            'RadarDetections',
                            msg => this.radarDetections3D(msg)
                        );
                        this.radar_detection_type = options.radar_detections;
                        break;
                    case 'none':
                    default:
                        this.radar_detections_points.removeAll();
                        this.radar_detection_type = 'none';
                        break;
                }
            }
        });
        this.websocket.subscribe('TrackerState', msg => this.handleTracks(msg));
        this.websocket.subscribe('dji_logging', msg => this.handleDJI(msg));
        this.websocket.subscribe('PlatformInfo', msg => {
            this.platformInfo(msg)
        });
        this.websocket.subscribe('OrientationMeasurement', msg => this.orientationMeasurement(msg));
        this.websocket.subscribe('CameraPoseParcel', msg => this.setCameraPose(msg));
        this.websocket.subscribe('RadarPose', msg => this.setRadarFieldOfView(msg));
        this.websocket.subscribe('SQH', msg => this.squareHeadDetection(msg));
        this.websocket.subscribe("DebugPose", msg => this.debugPoses(msg));
        this.websocket.subscribe("AdditionalStreams", msg => {
            CommunicationLink.send("additional_streams", msg);
        })
        this.websocket.subscribe("StreamInfo", msg => {
            console.log('STREAMINFO:', msg);
            CommunicationLink.send("streams", msg);
            this.streams = msg;
        })
        this.websocket.subscribe('connect', () => {
            console.log('Connected');
        });
        this.websocket.connect(url);


        this.viewer.selectedEntityChanged.addEventListener((entity) => {
            if (entity) {
                this.websocket.send({
                    type: 'setStream',
                    source_name: entity._name
                });
            }
        }, this);

        this.createInputListners();

        if (!this.scene.primitives.contains(this.radar_detections_points)) {
            this.scene.primitives.add(this.radar_detections_points);
        }

        this.terrain_sub.pipe(
            tap(prov => {
                console.log('GOT TERRAIN', prov);
            })
        ).subscribe(() => {
        })
        let pos_terrain = combineLatest([this.terrain_sub, this.tracker_location_sub])
        pos_terrain.pipe(map(args => {
            let [p, tl] = args;
            // @ts-ignore
            if (!p[0].availability) {
                tl[0].pos_latlon.height = 0;
                return from([Cesium.Cartographic.fromCartesian(tl[0].pos)]);
            } else {
                return from(Cesium.sampleTerrainMostDetailed(p[0], [Cesium.Cartographic.fromCartesian(tl[0].pos)]));
            }
        }), switchAll()).subscribe(p => {
            p = p[0]
            //TODO: remove constant TRACKER HEIGHT
            let tracker_pos_t = Cartesian3.fromRadians(p.longitude, p.latitude, p.height + TRACKER_HEIGHT);
            let height_diff = Cartesian3.subtract(tracker_pos_t, this.tracker_location.orig_pos, new Cartesian3())
            this.tracker_location.height_diff = height_diff;
            this.tracker_location.pos = tracker_pos_t;
            this.tracker_location.T = Matrix4.fromTranslationQuaternionRotationScale(tracker_pos_t, this.tracker_location.rot, unit_scale_scratch, this.tracker_location.T);
            this.tracker_location.pos_latlon = p;
            this.tracker_height = p.height;
        });

        CommunicationLink.subscribe("setTerrainProvider", provider => {
            if (!provider) {
                return;
            }
            provider.readyPromise.then(() => {
                this.terrain_sub.next([provider])
            });
        });
    }

    debugPoses(msg) {
        if (!msg.id) return;

        let translation = new Cesium.Cartesian3(
            msg.translation[0],
            msg.translation[1],
            msg.translation[2]
        );
        let quaternion = new Quaternion(msg.rotation[0], msg.rotation[1], msg.rotation[2], msg.rotation[3]);
        let T = Matrix4.fromTranslationQuaternionRotationScale(translation, quaternion, unit_scale_scratch);
        if (msg.id === 'frigg' && !!this.tracker_location) {
            this.tracker_location.T = T;
            this.tracker_location.pos = translation;
            this.tracker_location.rot = quaternion;
            let carto = Cartographic.fromCartesian(translation);
            if (!!carto) {
                let ground_height = this.scene.globe.getHeight(carto);
                // console.log('RADAR POS:', 'longitude:', carto.longitude, 'latitude:', carto.latitude, 'height:', carto.height);
                console.log('Frigg height: ', carto.height, " - ", ground_height, carto.height - ground_height);
            }

        }
        if (msg.id in this.debug_poses) {
            this.debug_poses[msg.id].modelMatrix = T;
        } else {
            this.debug_poses[msg.id] = new Cesium.DebugModelMatrixPrimitive({
                modelMatrix: T,
                length: 5,
            });
            this.viewer.entities.add({
                position: translation,
                label: {
                    text: msg.id,
                    font: "18px Helvetica",
                    fillColor: Cesium.Color.WHITE,
                    outlineColor: Cesium.Color.BLACK,
                    outlineWidth: 2,
                    style: Cesium.LabelStyle.FILL_AND_OUTLINE,
                    verticalOrigin: Cesium.VerticalOrigin.CENTER,
                    HorizontalOrigin: Cesium.HorizontalOrigin.RIGHT,
                },
            });
            this.viewer.scene.primitives.add(this.debug_poses[msg.id]);
        }
    }

    handleRadarOffset(msg) {
        console.log(`Radar Offset:\nmin: ${msg.min_range}\n max: ${msg.max_range}`)
        for (const radar_id in this.radarFOV_actual) {
            this.radarFOV_actual[radar_id].update({min_range: msg.min_range});
        }

    }

    radarDetections3D(msg) {
        this.radar_detections_points.removeAll();
        for (let i = 0; i < msg.x.length; i++) {
            let cart_point = new Cartesian3(msg.x[i], msg.y[i], msg.z[i]);
            const carto = this.scene.globe.ellipsoid.cartesianToCartographic(cart_point);
            const height = this.scene.globe.getHeight(carto) || 0;
            const pos = Cartesian3.fromRadians(carto.longitude, carto.latitude, height);

            this.radar_detections_points.add({
                position: cart_point, color: Cesium.Color.YELLOW, disableDepthTestDistance: 0, pixelSize: 10
            });

            this.radar_detections_points.add({
                position: pos,
                color: new Cesium.Color(1, 1, 1, 0.2),
                disableDepthTestDistance: Number.POSITIVE_INFINITY,
                pixelSize: 12
            });
        }
    }

    radarDetections2D(msg) {
        this.radar_detections_points.removeAll();
        for (let i = 0; i < msg.x.length; i++) {
            let cart_point = new Cartesian3(msg.x[i], msg.y[i], msg.z[i]);
            const carto = this.scene.globe.ellipsoid.cartesianToCartographic(cart_point);
            const height = this.scene.globe.getHeight(carto) || 0;
            const pos = Cartesian3.fromRadians(carto.longitude, carto.latitude, height);

            this.radar_detections_points.add({
                position: pos, color: Cesium.Color.YELLOW, disableDepthTestDistance: 0, pixelSize: 10
            });
        }
    }

    setCameraToCameraView(camera_frustum, camera_matrix) {
        const frustum = camera_frustum.clone();
        frustum.far = 10000000;
        let rotation_matrix = Matrix4.getMatrix3(camera_matrix, new Matrix3());
        const direction = Matrix3.multiplyByVector(rotation_matrix, new Cartesian3(0.0, 0.0, 1.0), new Cartesian3());
        const up = Matrix3.multiplyByVector(rotation_matrix, new Cartesian3(0.0, 1.0, 0.0), new Cartesian3());

        if (!!this.calibration.hfov) {
            console.log(frustum.fov, this.calibration.hfov);
            frustum.fov = Cesium.Math.toRadians(this.calibration.hfov);
        }

        this.viewer.camera.frustum = frustum;
        this.viewer.camera.setView({
            orientation: {
                direction: direction,
                up: up
            },
            destination: Matrix4.getTranslation(camera_matrix, new Cartesian3())
        });
    }

    createInputListners() {
        let handler = new Cesium.ScreenSpaceEventHandler(this.scene.canvas);

        let click_ground_action = (movement) => {
            let pickedObject = this.scene.pick(movement.position, 20, 20);
            if (!!pickedObject && !!pickedObject.id && pickedObject.id._type === 'TrackedObject') {
                if (pickedObject.id._tracker_id !== this.name) {
                    return;
                }
                let point = pickedObject.id.position._callback();
                point.height = 0;
                const carto = this.scene.globe.ellipsoid.cartesianToCartographic(point);
                const height = this.scene.globe.getHeight(carto) || 0;
                point = Cartesian3.fromRadians(carto.longitude, carto.latitude, height);

                let track_height = 0;
                if (this.tracker_location) {
                    Matrix4.multiplyByPoint(Matrix4.inverse(this.tracker_location.T, new Matrix4()), point, point);
                    track_height = point.z;
                }
                this.websocket.send({
                    type: 'SelectTrack',
                    height: track_height,
                    id: pickedObject.id._track_id
                });
            } else {
                const selected_entity = this.viewer.selectedEntity;
                if (
                    // !this.tracker_location ||
                    (!!selected_entity
                        && !!selected_entity._type
                        && selected_entity._type === 'sentry'
                        && selected_entity._name !== this.name
                    )) {
                    return;
                }
                let point = this.viewer.scene.pickPosition(
                    movement.position
                );
                if (!point) {
                    console.error('Picked position does not exist: ', point);
                    return;
                }
                const carto = this.scene.globe.ellipsoid.cartesianToCartographic(point);
                const height = this.scene.globe.getHeight(carto) || 0;
                point = Cartesian3.fromRadians(carto.longitude, carto.latitude, height);
                console.log('CLICKED MAP:', carto.latitude * 180 / Cesium.Math.PI, carto.longitude * 180 / Cesium.Math.PI, height);
                if (!!this.tracker_location) {
                    // Matrix4.multiplyByPoint(Matrix4.inverse(this.tracker_location.T, new Matrix4()), point, point);
                    this.websocket.send({
                        type: 'setPos',
                        pos: [point.x, point.y, point.z]
                    });
                    this.websocket.send({
                        type: 'setPosE',
                        pos: [point.x, point.y, point.z]
                    });
                } else {
                    this.websocket.send({
                        type: 'setPosE',
                        pos: [point.x, point.y, point.z]
                    });
                }
            }
        };
        // UL 61.392293396579056 11.44961955970494 849.8511001376945
        // BR 61.34208836515676 11.574746743689758 876.812792375843
        // 61.3694736975076 11.459978279141216 892.3037482899418
        // 61.3614160223334 11.573740317273575
        const start_calibration = (e) => {
            if (e.key === 'k' && !!this.camera.primitive) {
                this.startCalibration();
            } else if (e.key === 'p') {
                //CONVERT TO
                // this.viewer.camera.lookAt(Matrix4.multiplyByPoint(this.tracker_location.T, Cartesian3.UNIT_X, new Cartesian3()), new Cartesian3(1, 0, 0));
                const T_FRD_from_RDF = new Matrix3(
                    0, 0, 1,
                    1, 0, 0,
                    0, 1, 0
                );
                let T = Matrix4.multiplyByMatrix3(this.tracker_location.T, T_FRD_from_RDF, new Matrix4());
                this.setCameraToCameraView(this.panorama_frustum, T);
                // this.viewer.camera.position = this.tracker_location.pos;
                // this.viewer.camera.position = this.tracker_location.pos;
            } else if (e.key === 'r') {
                // this.swapPrimitiveShaders();
            }
        };
        document.addEventListener('keydown', start_calibration);
        handler.setInputAction(click_ground_action, Cesium.ScreenSpaceEventType.RIGHT_CLICK);
        handler.setInputAction(click_ground_action, Cesium.ScreenSpaceEventType.LEFT_CLICK);
    }

    startCalibration() {
        console.log('START CALIBRATION');
        this.is_calibrating = !this.is_calibrating;
        if (!!this.camera.primitive) {
            this.camera.primitive.show = !this.is_calibrating;
        }
        // this.viewer.camera.position = Matrix4.getTranslation(camera_matrix, new Cartesian3());
        if (this.is_calibrating) {
            const container = document.getElementById("popups");
            let video_element = document.createElement("img");
            video_element.setAttribute("id", "calibration-video");
            video_element.setAttribute("src", "http://192.168.2.90/axis-cgi/mjpg/video.cgi?camera=1&resolution=800x450&rotation=0&audio=0&mirror=0&fps=0&compression=0")
            video_element.setAttribute("autoPlay", "true");
            container.appendChild(video_element);
            //new WebRTCConnection("ws://" + this.streams.url + ":" + this.streams.streams["raw"], video_element);
        } else {
            document.getElementById("calibration-video").remove();
        }
    }

    swapPrimitiveShaders() {
        let cache = this.scene.context.shaderCache;
        for (let key in cache._shaders) {
            if (key.match(/computePosition/)) {// && !key.match(/main\(\).*?gl_FragColor.*?\}/s)) {
                let shader_program = cache._shaders[key].shaderProgram;
                let shader_source = cache._shaders[key].shaderProgram.vertexShaderSource;
                let new_shader_source = shader_source.sources[0].replaceAll(/czm_projection\s*?\*/g, "");
                cache._shaders[key].shaderProgram._vertexShaderSource.sources = [new_shader_source];
                // ShaderProgram.reinitialize(cache._shaders[key].shaderProgram);
                // console.log('\tKEY: ', key);
            }
        }
    }

    swapGlobeShader() {
        let globe_vs = this.scene.globe._surfaceShaderSet.baseVertexShaderSource.sources[1];
        globe_vs = globe_vs.replace(/getPosition3DMode.*?\{.*?\}/s, `getPosition3DMode(vec3 position, float height, vec2 textureCoordinates){
                    vec4 p_cam_rub = u_modifiedModelView * vec4(position, 1.0);
                    float depth = length(p_cam_rub.xyz);
                    float azi = atan(p_cam_rub.x, -p_cam_rub.z);
                    float elev = asin(p_cam_rub.y/length(p_cam_rub.xyz));
                    const float pi = 3.141592653589793;

                    return vec4(azi/(pi/2.), 3.55555*elev/(pi/2.), depth/4000., 1.);
                    }
                    `);
        this.scene.globe._surfaceShaderSet.baseVertexShaderSource.sources[1] = globe_vs;
    }

    setCameraPose(msg) {
        if (!this.tracker_location) {
            return;
        }
        let translation = new Cesium.Cartesian3(
            msg.translation[0],
            msg.translation[1],
            msg.translation[2]
        );
        let quaternion = new Cesium.Quaternion(msg.rotation[0], msg.rotation[1], msg.rotation[2], msg.rotation[3]);

        let T = Matrix4.fromTranslationQuaternionRotationScale(translation, quaternion, new Cartesian3(1.0, 1.0, 1.0));
        // T = Matrix4.multiply(T_cart_from_epe, T, T);

        let camera = {
            fov: msg.fov,
            frame_size: msg.frame_size,
            T: T
        }
        let camera_frustum = new Cesium.PerspectiveFrustum({
            fov: camera.fov,
            aspectRatio: camera.frame_size[0] / camera.frame_size[1],
            near: 1.0,
            far: 400.0
        });
        if (this.camera.primitive && Math.abs(this.camera.fov - msg.fov) < 0.01) {
            this.camera.primitive.modelMatrix = T;
            this.camera.T = T;
        } else {
            this.updateCameraPrimitives(T, camera_frustum);
        }
        if (this.is_calibrating) {
            this.camera.primitive.show = false;
            this.setCameraToCameraView(camera_frustum, T)
        }

    }

    updateCameraPrimitives(T, camera_frustum, color) {
        let tmp_primitive = this.createCameraPrimitive(camera_frustum, T, color);
        // this.scene.primitives.add(this.createCameraPrimitive(camera_frustum, T, new Cesium.ColorGeometryInstanceAttribute(1.0, 0.0, 0.0, 0.5)));
        this.scene.primitives.add(tmp_primitive)
            .readyPromise.then(() => {
            if (this.camera.primitive) {
                this.scene.primitives.remove(this.camera.primitive);
            }
            tmp_primitive.show = !this.is_calibrating;
            this.camera.primitive = tmp_primitive;
        });
    }

    createCameraPrimitive(camera_frustum, T, color) {
        let camera_geometry = new Cesium.FrustumGeometry({
            frustum: camera_frustum,
            origin: new Cartesian3(),
            orientation: new Quaternion(0., 0., 0., 1.0)
        });
        let camera_instance = new Cesium.GeometryInstance({
            geometry: camera_geometry,
            attributes: {
                color: (!!color) ? color : new Cesium.ColorGeometryInstanceAttribute(0.0, 1.0, 1.0, 0.2)
            }
        });
        let tmp_primitive = new Cesium.Primitive({
            id_: this.name + '_ptz',
            geometryInstances: camera_instance,
            modelMatrix: T,
            appearance: new Cesium.PerInstanceColorAppearance({
                closed: true,
                translucent: true
            }),
            allowPicking: false,
            show: false
        });
        return tmp_primitive;
    }

    setRadarFieldOfView(msg) {
        if (!this.tracker_location) {
            return;
        }
        let translation = new Cesium.Cartesian3(
            msg.translation[0],
            msg.translation[1],
            msg.translation[2]
        );
        let quaternion = new Cesium.Quaternion(msg.rotation[0], msg.rotation[1], msg.rotation[2], msg.rotation[3]);
        let T = Matrix4.fromTranslationQuaternionRotationScale(translation, quaternion, new Cartesian3(1.0, 1.0, 1.0));
        let T_NED_from_ECEF = Matrix4.inverse(Transforms.northEastDownToFixedFrame(translation), new Matrix4());
        let R_NED_from_ECEF = Quaternion.fromRotationMatrix(Matrix4.getMatrix3(T_NED_from_ECEF, new Matrix3()))
        let radar_quat = Quaternion.multiply(R_NED_from_ECEF, quaternion, new Quaternion())
        let hpr_radar = HeadingPitchRoll.fromQuaternion(radar_quat);

        let carto = Cartographic.fromCartesian(translation);
        if (!!carto) {
            let ground_height = this.scene.globe.getHeight(carto);
            // console.log('RADAR POS:', 'longitude:', carto.longitude, 'latitude:', carto.latitude, 'height:', carto.height);
            console.log('RADAR ID', msg['radar_id'], 'RADAR POS', 'longitude:', 180 * carto.longitude / Math.PI, 'latitude:', carto.latitude * 180 / Math.PI, 'HEIGHT: ', carto.height, " - ", ground_height, carto.height - ground_height);
            console.log('RADAR ROT:', 'heading:', -hpr_radar.heading * 180 / Math.PI, 'pitch:', hpr_radar.pitch * 180 / Math.PI);
        }
        // let ground_height = this.scene.globe.getHeight(carto);
        // let T_absolute = Matrix4.multiply(this.tracker_location, T, new Matrix4())

        if (!(msg.radar_id in this.radarFOV_actual)) {
            console.log('CREATING RADAR POSE: ', msg.radar_id);
            this.radarFOV_actual[msg.radar_id] = new RadarFoVDrawer({
                ...default_radar_fov,
                T: T
            }, Cesium.Color.YELLOW.withAlpha(0.8))
        } else {
            CommunicationLink.send("RadarPose", {
                T: T
            });
            console.log('UPDATING RADAR POSE: ', msg.radar_id);
            this.radarFOV_actual[msg.radar_id].update({T: T});//, orientation: quaternion});
        }
    }


    squareHeadDetection(msg) {
        if (!this.show_sqh || !this.tracker_location) {
            return;
        }
        let point = new Cartesian3(msg.sensor_x, msg.sensor_y, msg.sensor_z);
        Matrix4.multiplyByPoint(this.tracker_location.T, point, point);

        console.log('SQH detection: ', msg.class);
        if (msg.class === 'Støy' || msg.class === 'Bakgrunn' || msg.score < 0.3) {
            if (this.sqh.entity) {
                this.sqh.entity.show = false;
            }
            return;
        }

        this.sqh.orientation = Cesium.Transforms.headingPitchRollQuaternion(
            point,
            new Cesium.HeadingPitchRoll(msg.azi_rad - Cesium.Math.PI_OVER_TWO, msg.elev_rad, 0.0)
        )
        this.sqh.position = point;
        if (!this.sqh.entity) {
            this.sqh.entity = this.viewer.entities.add({
                name: "SquareHead",
                position: new Cesium.CallbackProperty(() => {
                    return this.sqh.position;
                }, false),
                orientation: new Cesium.CallbackProperty(() => {
                    return this.sqh.orientation
                }, false),
                allowPicking: false,
                ellipsoid: {
                    radii: new Cesium.Cartesian3(50.0, 50.0, 50.0),
                    innerRadii: new Cesium.Cartesian3(5, 5, 5),
                    minimumClock: Cesium.Math.toRadians(-5.0),
                    maximumClock: Cesium.Math.toRadians(5.0),
                    minimumCone: Cesium.Math.toRadians(85.0),
                    maximumCone: Cesium.Math.toRadians(95.0),
                    material: Cesium.Color.DARKCYAN.withAlpha(0.3),
                    outline: true,
                },
            });
        } else {
            this.sqh.entity.show = true;
        }
    }

    platformInfo(msg) {
        let translation = new Cesium.Cartesian3(
            msg.translation[0],
            msg.translation[1],
            msg.translation[2]
        );

        let quaternion = new Cesium.Quaternion(msg.rotation[0], msg.rotation[1], msg.rotation[2], msg.rotation[3]);
        let T = Matrix4.fromTranslationQuaternionRotationScale(translation, quaternion, unit_scale_scratch);
        this.name = msg.tracker_id;


        let carto = Cartographic.fromCartesian(translation);
        carto.height += 20;
        const billboard_pos = Cartographic.toCartesian(carto);

        let first_tracker_location = false;
        if (!this.tracker_location) {
            first_tracker_location = true;
        }
        this.tracker_location = {
            height_diff: Cartesian3.subtract(translation, translation, new Cartesian3()),
            orig_pos: translation,
            pos: translation,
            T: T,
            rot: quaternion
        };
        if (first_tracker_location) {
            carto.height += 200
            const camera_pos = Cartographic.toCartesian(carto)
            const initialOrientation = new Cesium.HeadingPitchRoll.fromDegrees(0.0, -90.0, 0.0);
            this.scene.camera.setView({
                destination: camera_pos,
                orientation: initialOrientation
            });
        }

        // this.tracker_location_sub.next([this.tracker_location]);

        if (!!this.platform_entity) {
            return;
        }
        // this.createVideoRenderingPanel(T);
        const location_entity = new Cesium.Entity(
            {
                position: new Cesium.CallbackProperty(() => {
                    return billboard_pos;
                }, false),
                name: msg.tracker_id,
                // viewFrom: new Cartesian3(0, 0, 100),
                type: 'sentry',
            });
        msg.tracker_id = msg.tracker_id || 'sentry';
        if (msg.tracker_id === 'frigg') {
            location_entity.model = new Cesium.ModelGraphics({
                // uri: 'models/boat3_rotated.gltf',
                uri: 'models/odin_smaller3.glb',
                scale: 1,
                minimumPixelSize: 100,
                maximumScale: 1000,
                color: Object.freeze(Cesium.Color.fromCssColorString("#333333")),
                colorBlendMode: Cesium.ColorBlendMode.HIGHLIGHT,
                colorBlendAmount: 1,
                // heightReference: Cesium.HeightReference.CLAMP_TO_TERRAIN,
            })
            location_entity.position = new Cesium.CallbackProperty(() => {
                return this.tracker_location.pos;
            }, false);
            location_entity.orientation = new Cesium.CallbackProperty(() => {
                return this.tracker_location.rot;
            }, false);
        } else {
            location_entity.polyline = new Cesium.PolylineGraphics({
                positions: new Cesium.CallbackProperty(() => {
                    return [this.tracker_location.pos, billboard_pos]
                }, false),
                width: 2,
                material: Cesium.Color.LIGHTBLUE.withAlpha(0.25)
            });
            location_entity.billboard = new Cesium.BillboardGraphics({
                image: SensorPlatform,
                pixelOffset: new Cesium.Cartesian2(0, 5),
                sizeInMeters: false,
                color: Cesium.Color.WHITE.withAlpha(0.5),
                // scale: 0,
                width: 60,
                height: 60,
            });
        }


        this.viewer.entities.add(location_entity);
        this.platform_entity = location_entity;
        store.dispatch({
            type: 'platforms/register', payload: {
                identifier: {
                    id: "sentry-" + msg.tracker_id
                },
                type: msg.tracker_id,
                entity_id: location_entity.id,
                name: "sentry-" + msg.tracker_id,
                capabilities: []
            }
        })
        CommunicationLink.send('PlatformInfo',
            msg
        );
        CommunicationLink.send('platforms',
            {
                entity: this.platform_entity,
                type: this.name,
                viewer: this.viewer
            });
    }

    createVideoRenderingPanel(T) {
        this.ellipsoid_geometry = new Cesium.EllipsoidGeometry({
            radii: new Cartesian3(10.0, 10.0, 10.0),
            minimumClock: -Cesium.Math.toRadians(0),
            maximumClock: Cesium.Math.toRadians(180),
            minimumCone: Cesium.Math.toRadians(70),
            maximumCone: Cesium.Math.toRadians(110)
        });

        let ellipsoid_instance = new Cesium.GeometryInstance({
            geometry: this.ellipsoid_geometry,
            attributes: {
                color: new Cesium.ColorGeometryInstanceAttribute(0.0, 1.0, 1.0, 0.4)
            }
        });

        let video_element = document.getElementById("panorama");

        video_element.addEventListener("play", () => {
            this.video_material = Cesium.Material.fromType("Image", {
                image: video_element,
                color: new Cesium.Color(1, 1, 1, 0.3),
                repeat: new Cesium.Cartesian2(2, -4.5)
            });
            // this.video_material
            this.video_material.shaderSource = this.video_material.shaderSource.replace("materialInput.st", "materialInput.st + vec2(0.5, 0.75)")
            this.video_apperance = new Cesium.MaterialAppearance({
                material: this.video_material,
                translucent: true
            });
            let tmp_primitive = new Cesium.Primitive({
                id_: this.name + '_ptz',
                geometryInstances: ellipsoid_instance,
                modelMatrix: T,
                appearance: this.video_apperance,
                allowPicking: false,
                show: true
            });
            this.viewer.scene.primitives.add(tmp_primitive);
        });
    }

    handleTracks(msg) {
        if (!this.tracker_location) {
            return;
        }
        let track_life_start = JulianDate.now();
        let track_life_end = JulianDate.now();
        track_life_end.secondsOfDay += 4;
        let live_tracks = {};
        for (let object of msg.objects || []) {
            //TODO: filter on label and confidence?
            // if (object.labels_conf.length > 2 && object.labels_conf[1] > 0.5) {
            //     continue;
            // }
            let point_high = new Cesium.Cartesian3(object.pos[0], object.pos[1], object.pos[2]);
            live_tracks[object.id] = true;
            // let point_high = new Cesium.Cartesian3(object.pos[0], object.pos[1], this.tracker_height-20);

            // Matrix4.multiplyByPoint(this.tracker_location.T, point_high, point_high)
            // Matrix4.multiplyByPoint(this.tracker_location.T, point_high, point_high)
            const p_carto = this.scene.globe.ellipsoid.cartesianToCartographic(point_high);
            const p_height = this.scene.globe.getHeight(p_carto) || 0;
            if (p_carto.height < p_height) {
                point_high = Cartesian3.fromRadians(p_carto.longitude, p_carto.latitude, p_height + 20);
            }
            let point_low = Cesium.Cartesian3.fromRadians(p_carto.longitude, p_carto.latitude, p_height);
            // let point_high = Cesium.Cartesian3.fromRadians(p_carto.longitude, p_carto.latitude, p_height + 20);

            let track_life = new Cesium.TimeIntervalCollection([new Cesium.TimeInterval({
                start: track_life_start,
                stop: track_life_end
            })]);

            let track = this.tracks[object.id] || {};
            if (!(object.id in this.tracks)) {
                track = this.tracks[object.id] = {};
                track.entity = this.viewer.entities.add(
                    new Cesium.Entity({
                        availability: track_life,
                        position: new Cesium.CallbackProperty(() => {
                            if (!(object.id in this.tracks)) {
                                return new Cartesian3(0, 0, 0);
                            }
                            return track.position_high || point_high;
                        }, false),
                        name: this.name + ' - ' + object.id,
                        type: 'TrackedObject',
                        track_id: object.id,
                        tracker_id: this.name,
                        polyline: {
                            positions: new Cesium.CallbackProperty((time, result) => {
                                if (!(object.id in this.tracks)) {
                                    return result;
                                }
                                return [track.position, track.position_high]
                            }, false),
                            width: 2,
                            material: (object.label < 2) ? Cesium.Color.GRAY.withAlpha(0.8) : Cesium.Color.RED.withAlpha(0.8)
                        },
                        billboard: {
                            image: this.svg_map[object.label],
                            pixelOffset: new Cesium.Cartesian2(0, 5),
                            sizeInMeters: false,
                            color: Cesium.Color.WHITE.withAlpha(1.0),
                            // scale: 0,
                            width: 25,
                            height: 25
                            // color: (msg.tracker_id === 'tor') ? Cesium.Color.LIGHTSKYBLUE : Cesium.Color.AQUAMARINE,
                            // pixelSize: 20,
                            // heightReference: Cesium.HeightReference.RELATIVE_TO_GROUND
                        },
                    }));
                console.log('SVG:', object.label, this.svg_map[object.label]);
                track.position = point_low;
                track.position_high = point_high;
                track.label = object.label;
            } else {
                track.position = point_low;
                track.position_high = point_high;
                track.entity._availability._intervals[0].stop = track_life_end;
                if (object.label !== track.label) {
                    track.entity.billboard.image = this.svg_map[object.label];
                    if (object.label < 2) {
                        track.entity.polyline.material = Cesium.Color.GRAY.withAlpha(0.8);
                    }
                }
            }
        }
        for (let track_id in this.tracks) {
            if (!live_tracks[track_id] || (!!this.tracks[track_id].entity && JulianDate.compare(this.tracks[track_id].entity._availability._intervals[0].stop, track_life_start) < 0)) {
                this.viewer.entities.remove(this.tracks[track_id].entity);
                delete this.tracks[track_id];
            }
        }
    }

    handleDJI(msg) {
        if (!this.home_height || this.home_height < 0) {
            if (!!msg.home_latitude && !!msg.home_longitude) {
                let home_pos = Cesium.Cartographic.fromDegrees(msg.home_longitude, msg.home_latitude, 0);
                this.home_height = this.scene.globe.getHeight(
                    home_pos
                ) || 0;
                if (!this.dji_home_pos) {
                    this.dji_home_pos = this.viewer.entities.add({
                        position: Cartesian3.fromDegrees(msg.home_longitude, msg.home_latitude, this.home_height),
                        point: {
                            pixelSize: 5,
                            color: Cesium.Color.RED,
                            heightReference: Cesium.HeightReference.CLAMP_TO_GROUND
                        }
                    });
                    console.log('HOME POS:', home_pos, this.home_height)
                } else {
                    this.home_height = 0;
                }
                if (this.drone) {
                    this.drone.base_height = this.home_height;
                }
            }
        } else {
            this.dji_home_pos.position = Cartesian3.fromDegrees(msg.home_longitude, msg.home_latitude, this.home_height);
        }


        // const ENU_from_NED = new Matrix3(0, 1, 0, 1, 0, 0, 0, 0, -1);
        let drone_rot = new Quaternion(msg.rotation[0], msg.rotation[1], msg.rotation[2], msg.rotation[3]);
        // let R = Matrix3.IDENTITY;
        // const yaw = Matrix3.fromHeadingPitchRoll(new HeadingPitchRoll(Cesium.Math.toRadians(180), 0, 0));
        // R = Matrix3.multiply(ENU_from_NED, R, new Matrix3());
        // R = Matrix3.multiply(yaw, R, R);

        const pos = new Cartesian3(msg.translation[0], msg.translation[1], msg.translation[2]); //Cartesian3.fromDegrees(msg.longitude, msg.latitude, msg['altitude']);
        let T = Matrix4.fromTranslationQuaternionRotationScale(pos, drone_rot, unit_scale_scratch);
        T = Matrix4.multiplyByMatrix3(T, NED_from_ENU, T);
        if (!this.drone) {
            this.dji_debug_pose = this.scene.primitives.add(new Cesium.DebugModelMatrixPrimitive({
                modelMatrix: T,
                length: 4
            }))
            this.drone = this.scene.primitives.add(Cesium.Model.fromGltf({
                url: 'models/Drone.glb',
                scale: 2.,
                minimumPixelSize: 10,
                maximumScale: 1000,
                color: Cesium.Color.WHITE,
                colorBlendMode: Cesium.ColorBlendMode.HIGHLIGHT,
                colorBlendAmount: 0.9,
                modelMatrix: T
            }))
        } else {
            this.drone.modelMatrix = T;
            this.dji_debug_pose.modelMatrix = T;
        }
    }

    orientationMeasurement(msg) {
        if (!this.drone) {
            return;
        }
        // this.dji_debug_pose.show = false;
        const hpr = new Cesium.HeadingPitchRoll(0, msg['back_angle_r'], msg['side_angle_r'])
        const quat = Quaternion.fromHeadingPitchRoll(hpr);
        const pos = Matrix4.getTranslation(this.drone.modelMatrix, new Cartesian3());
        let T2 = Matrix4.fromTranslationQuaternionRotationScale(
            new Cartesian3(0, 0, 0), quat, unit_scale_scratch
        );
        // var polyline = new Cesium.PolylineGeometry({
        //   positions : [new Cartesian3(),
        //   width : 10.0
        // });
        // let geometry = Cesium.PolylineGeometry.createGeometry(polyline);
        let T_cart_from_drone_origo = Transforms.northEastDownToFixedFrame(pos);
        let drone_rot = new Quaternion(msg.rotation[0], msg.rotation[1], msg.rotation[2], msg.rotation[3]);
        // const pos = new Cartesian3(msg.translation[0], msg.translation[1], msg.translation[2]); //Cartesian3.fromDegrees(msg.longitude, msg.latitude, msg['altitude']);
        let T = Matrix4.fromTranslationQuaternionRotationScale(
            pos, drone_rot, unit_scale_scratch
        );
        T2 = Matrix4.multiply(T_cart_from_drone_origo, T2, T2);
        if (!this.orientation_debug_pose) {
            this.orientation_debug_pose = this.scene.primitives.add(new Cesium.DebugModelMatrixPrimitive({
                modelMatrix: T,
                length: 10
            }))
            this.orientation_debug_pose2 = this.scene.primitives.add(new Cesium.DebugModelMatrixPrimitive({
                modelMatrix: T2,
                length: 10
            }))
        } else {
            this.orientation_debug_pose.modelMatrix = T
            this.orientation_debug_pose.show = false;
            this.orientation_debug_pose2.show = true;
            this.orientation_debug_pose2.modelMatrix = T
        }
    }
}


export default SentryPlatform;
