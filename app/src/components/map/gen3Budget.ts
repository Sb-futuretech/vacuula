import type { NoGoLine, Point, Zone } from './types'

// Limits of the D7 (gen3, firmware 4.5.3-189) for the zones and no-go lines of one map, measured
// with build/pi/d7_boundary_test.py (see FORK.md, "What we learned about the D7"):
// - it keeps at most 10 points per zone or line and drops further ones without a word;
// - it answers every save with all boundaries of the map, and if that answer would pass 2044 bytes
//   it sends nothing and closes the connection (4.6.0: stops answering), until the set is smaller.
// The server keeps the real ids, names and colours and gives the robot a short form (a short id, an
// empty name and colour, 3 decimals: server gen3/boundary_alias.py), so only that form counts here.
export const GEN3_MAX_POINTS_PER_BOUNDARY = 10
export const GEN3_REPLY_LIMIT = 2044

// {"version":1,"reqId":"1951","result":"ok","data": {"boundaries": [...]}} around the list,
// with one byte spare for when the request counter reaches 5 digits
const ENVELOPE = 68
// the most one more point can add: [0.123,0.567] and its comma
export const GEN3_POINT_BYTES = 14

// the robot gets each coordinate rounded to 3 decimals (0.40996 -> 0.41), about 1-2 cm on a flat
const round3 = (v: number) => Math.round(v * 1e3) / 1e3
export const roundPoint = ([x, y]: Point): Point => [round3(x), round3(y)]
// the longest short id the server hands out for a while ("a".."z", "ba".."zz", then 3 letters)
const SHORT_ID = 'aaa'

type Boundary = NoGoLine | Zone

// A switched-off no-go line never reaches the robot: the server keeps it (a D7 would obey it anyway,
// server gen3/disabled_boundaries.py), so it costs no bytes.
export const isDisabledLine = (b: Boundary) => b.type === 'polyline' && b.enabled === false

// Bytes of the robot's answer to saving these boundaries in the short form: compact JSON of the
// fields it keeps, a space after "vertices": for each one, and the envelope. Every boundary the robot
// gets counts as switched off ("enabled":false is one byte longer, a zone can still be switched off).
export function gen3ReplyBytes(boundaries: Boundary[]): number {
    const onRobot = boundaries.filter(b => !isDisabledLine(b))
    const echo = onRobot.map(b => ({
        id: SHORT_ID, type: b.type, vertices: b.vertices.map(roundPoint), name: '', color: '', enabled: false,
    }))
    return ENVELOPE + new TextEncoder().encode(JSON.stringify(echo)).length + onRobot.length
}

// what one more feature with this many points and no name costs at least
export function gen3FeatureBytes(type: Boundary['type'], points: number): number {
    const sample: Boundary = {
        id: '00000000-0000-0000-0000-000000000000', name: '', color: '#000000', type, enabled: true,
        vertices: Array.from({ length: points }, () => [0.1234, 0.5678] as Point),
    }
    return gen3ReplyBytes([sample, sample]) - gen3ReplyBytes([sample])
}
