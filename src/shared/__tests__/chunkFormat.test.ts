import { describe, expect, it } from 'vitest';
import {
  FacadeStyle,
  LanduseKind,
  ORIGIN_LAT,
  ORIGIN_LON,
  PropKind,
  RoadClass,
  RoofType,
  decodeChunk,
  encodeChunk,
  enuToLatLon,
  ensureCCW,
  latLonToEnu,
  polygonSignedArea,
  type ChunkData,
} from '../chunkFormat';

describe('chunkFormat', () => {
  it('round-trips lat/lon <-> ENU within 0.1m across Tashkent bbox', () => {
    const samples = [
      { lat: ORIGIN_LAT, lon: ORIGIN_LON },
      { lat: 41.31368, lon: 69.27899 }, // Temurids Museum
      { lat: 41.31207, lon: 69.25195 }, // Nest One
      { lat: 41.298, lon: 69.292 }, // SE corner
    ];
    for (const s of samples) {
      const enu = latLonToEnu(s.lat, s.lon);
      const back = enuToLatLon(enu.x, enu.z);
      const errLat = Math.abs(back.lat - s.lat) * 111320;
      const errLon = Math.abs(back.lon - s.lon) * 111320 * Math.cos((ORIGIN_LAT * Math.PI) / 180);
      expect(errLat).toBeLessThan(0.1);
      expect(errLon).toBeLessThan(0.1);
    }
  });

  it('normalizes building polygon winding consistently', () => {
    const cw = [
      { x: 0, z: 0 },
      { x: 10, z: 0 },
      { x: 10, z: 10 },
      { x: 0, z: 10 },
    ];
    const norm = ensureCCW(cw);
    expect(polygonSignedArea(norm)).toBeLessThan(0);
    expect(polygonSignedArea(ensureCCW(norm))).toBeLessThan(0);
  });

  it('encodes and decodes TDCH v2 binary chunks faithfully', () => {
    const original: ChunkData = {
      cx: -1,
      cz: 0,
      roads: [
        {
          roadClass: RoadClass.Primary,
          lanes: 4,
          width: 13.6,
          speedLimit: 60,
          flags: 6,
          name: 'Amir Temur Avenue',
          points: [
            { x: 0, z: 0 },
            { x: 120.5, z: -42.25 },
            { x: 250, z: -90 },
          ],
        },
      ],
      buildings: [
        {
          osmId: 12345678,
          baseY: 3.2,
          height: 24.5,
          roofType: RoofType.Flat,
          facadeStyle: FacadeStyle.Monumental,
          flags: 0,
          colorTint: 0xebe4d6,
          points: [
            { x: 10, z: 10 },
            { x: 10, z: 30 },
            { x: 35, z: 30 },
            { x: 35, z: 10 },
          ],
        },
      ],
      landuse: [
        {
          kind: LanduseKind.Park,
          points: [
            { x: 50, z: 50 },
            { x: 50, z: 80 },
            { x: 90, z: 80 },
          ],
        },
      ],
      props: [
        { x: 12, z: 4, yaw: 1.57, kind: PropKind.Streetlight, scale: 1.0 },
        { x: 20, z: 8, yaw: 0.4, kind: PropKind.TreeBroadleaf, scale: 1.25 },
        { x: 30, z: 12, yaw: 0.8, kind: PropKind.Crosswalk, scale: 11.2 },
      ],
      colliders: [{ x: 22.5, z: 20, hx: 12.5, hz: 10, height: 24.5, yaw: 0 }],
      junctions: [{ x: 120.5, z: -42.25, radius: 9.5, isPrimary: true }],
    };

    const bin = encodeChunk(original);
    const decoded = decodeChunk(bin);

    expect(decoded.cx).toBe(-1);
    expect(decoded.cz).toBe(0);
    expect(decoded.roads).toHaveLength(1);
    expect(decoded.roads[0].name).toBe('Amir Temur Avenue');
    expect(decoded.roads[0].flags).toBe(6);
    expect(decoded.roads[0].points[1].x).toBeCloseTo(120.5, 4);
    expect(decoded.buildings).toHaveLength(1);
    expect(decoded.buildings[0].osmId).toBe(12345678);
    expect(decoded.buildings[0].baseY).toBeCloseTo(3.2, 4);
    expect(decoded.buildings[0].height).toBeCloseTo(24.5, 4);
    expect(decoded.buildings[0].facadeStyle).toBe(FacadeStyle.Monumental);
    expect(decoded.buildings[0].colorTint).toBe(0xebe4d6);
    expect(decoded.landuse).toHaveLength(1);
    expect(decoded.props).toHaveLength(3);
    expect(decoded.props[1].kind).toBe(PropKind.TreeBroadleaf);
    expect(decoded.props[2].kind).toBe(PropKind.Crosswalk);
    expect(decoded.props[2].scale).toBeCloseTo(11.2, 4);
    expect(decoded.colliders).toHaveLength(1);
    expect(decoded.junctions).toHaveLength(1);
    expect(decoded.junctions[0].radius).toBeCloseTo(9.5, 4);
    expect(decoded.junctions[0].isPrimary).toBe(true);
  });
});
