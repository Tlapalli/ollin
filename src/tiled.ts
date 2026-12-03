import { anchorX, anchorY, Position, Sprite } from './components'
import type { Game } from './core'
import type { Entity } from './ecs'
import { Renderer } from './render'

/** The subset of the Tiled JSON map format (.tmj) that Ollin reads. */
export interface TiledMap {
  orientation: string
  infinite?: boolean
  width: number
  height: number
  tilewidth: number
  tileheight: number
  layers: TiledLayer[]
  tilesets: TiledTileset[]
}

/** A layer of a Tiled JSON map: tiles, objects, a group of layers, or an image (ignored). */
export type TiledLayer =
  | { type: 'tilelayer'; name: string; visible?: boolean; offsetx?: number; offsety?: number; width: number; data: number[] | string; encoding?: string }
  | { type: 'objectgroup'; name: string; offsetx?: number; offsety?: number; objects: TiledRawObject[] }
  | { type: 'group'; name: string; visible?: boolean; offsetx?: number; offsety?: number; layers: TiledLayer[] }
  | { type: 'imagelayer'; name: string }

/** A tileset reference in a Tiled JSON map. */
export interface TiledTileset {
  firstgid: number
  /** External tileset file; only JSON (.tsj) is supported. */
  source?: string
  image?: string
  tilewidth?: number
  tileheight?: number
  margin?: number
  spacing?: number
}

interface TiledRawObject {
  id: number
  name: string
  type?: string
  class?: string
  x: number
  y: number
  width: number
  height: number
  point?: boolean
  properties?: { name: string; value: unknown }[]
}

/** An object from a Tiled object layer (spawn points, triggers), in world pixels. `properties` holds its custom properties. */
export interface TiledObject {
  id: number
  name: string
  /** Tiled "class" (or "type" in older versions). */
  type: string
  layer: string
  /** z of the object layer, to spawn things between tile layers. */
  z: number
  x: number
  y: number
  width: number
  height: number
  properties: Record<string, unknown>
}

/** A spawned Tiled map: its size, tile entities by layer, objects, and lookups for collision and grid logic. */
export interface Tilemap {
  /** Map size in pixels. */
  width: number
  height: number
  tileWidth: number
  tileHeight: number
  /** Tile entities by layer name. Hidden layers get `Position` only (handy for collision layers). */
  layers: Record<string, Entity[]>
  objects: TiledObject[]
  /**
   * The tile of `layer` under a world point, or -1: `map.tileAt('walls', x, y + h / 2) >= 0` tests a character's feet.
   * Isometric maps test the cell's diamond, not the (taller) tile image. Despawned tiles read as -1. Throws for a layer
   * name the map does not have, since that is a typo rather than an empty cell.
   */
  tileAt(layer: string, x: number, y: number): Entity
  /** Map size in cells. */
  cols: number
  rows: number
  /** The grid cell under a world point (it may be outside the map), for pathfinding and grid logic. */
  cellAt(x: number, y: number): { col: number; row: number }
  /** The world point at the center of a cell (of its diamond on isometric maps): where things standing on it sit. */
  cellCenter(col: number, row: number): { x: number; y: number }
  /**
   * Moves `e` by (`dx`, `dy`) and stops it against the tiles of `layer`, one axis at a time so it slides along
   * walls, in steps no longer than a tile so fast movers never pass through. Its box is its `Sprite` box, placed by
   * `Anchor`. Returns which axes were blocked: `const hit = map.moveAndCollide(player, vx * dt, vy * dt, 'walls')`,
   * then `if (hit.y) vy = 0`, and the player stands on ground when that happened while falling. A hidden layer works
   * as an invisible collision layer. Orthogonal maps only.
   */
  moveAndCollide(e: Entity, dx: number, dy: number, layer: string): { x: boolean; y: boolean }
}

/** A tileset already loaded as a texture: gids from `firstgid` map to frames 0, 1, 2... */
export interface LoadedTileset {
  firstgid: number
  texture: number
  /** Tile image size when it differs from the map grid (tall isometric blocks). Default: the map's tile size. */
  tileWidth?: number
  tileHeight?: number
}

// Tiled stores flip/rotation flags in the top four bits of each gid.
// ponytail: horizontal and vertical flips map to Sprite.flipX/flipY; diagonal flips (90° rotations) are ignored
const GID_MASK = 0x0fffffff
const FLIP_X = 0x80000000
const FLIP_Y = 0x40000000

/**
 * Spawns one entity per non-empty tile with `z = baseZ + layer index` (object layers take an index too,
 * so objects can sit between tile layers). Like Tiled, a tile image sits on the bottom of its cell, so tall
 * tiles grow upward. Orthogonal cells are the grid squares; isometric cells are diamonds, and object
 * positions are converted to screen pixels.
 */
// ponytail: one entity per tile; switch to chunked static meshes if maps reach hundreds of thousands of tiles
export function spawnTilemap(game: Game, map: TiledMap, tilesets: LoadedTileset[], options: { z?: number } = {}): Tilemap {
  const { world } = game
  const baseZ = options.z ?? 0
  const iso = map.orientation === 'isometric'
  if (!iso && map.orientation !== 'orthogonal') throw new Error(`Tiled: only orthogonal and isometric maps are supported, got "${map.orientation}"`)
  if (map.infinite) throw new Error('Tiled: infinite maps are not supported; disable "Infinite" in the map properties')

  const { tilewidth: tw, tileheight: th } = map
  const sorted = [...tilesets].sort((a, b) => b.firstgid - a.firstgid)
  // Isometric: the top corner of cell (col, row) is at ((col - row) * tw/2 + originX, (col + row) * th/2).
  const originX = (map.height * tw) / 2
  /** Per tile layer: the entity in each cell (-1 if empty), its generation when spawned, and the layer offset. */
  const grids = new Map<string, { cells: Int32Array; generations: Uint32Array; ox: number; oy: number }>()
  const cellAt = (x: number, y: number) => {
    if (!iso) return { col: Math.floor(x / tw), row: Math.floor(y / th) }
    const u = (x - originX) / (tw / 2)
    const v = y / (th / 2)
    return { col: Math.floor((v + u) / 2), row: Math.floor((v - u) / 2) }
  }
  const cellCenter = (col: number, row: number) =>
    iso ? { x: (col - row) * (tw / 2) + originX, y: (col + row + 1) * (th / 2) } : { x: (col + 0.5) * tw, y: (row + 0.5) * th }
  const tileAt = (layer: string, px: number, py: number): Entity => {
    const grid = grids.get(layer)
    if (!grid) throw new Error(`Tiled: no tile layer named "${layer}"`)
    const { col, row } = cellAt(px - grid.ox, py - grid.oy)
    if (col < 0 || row < 0 || col >= map.width || row >= map.height) return -1
    const e = grid.cells[row * map.width + col]
    return e >= 0 && world.generation(e) === grid.generations[row * map.width + col] ? e : -1
  }
  const solid = (grid: { cells: Int32Array; generations: Uint32Array }, col: number, row: number) => {
    if (col < 0 || row < 0 || col >= map.width || row >= map.height) return false
    const e = grid.cells[row * map.width + col]
    return e >= 0 && world.generation(e) === grid.generations[row * map.width + col]
  }
  // Gap that keeps touching edges from counting as overlap.
  const EPS = 1e-4
  const moveAndCollide = (e: Entity, dx: number, dy: number, layer: string) => {
    if (iso) throw new Error('Tiled: moveAndCollide works on orthogonal maps only')
    const grid = grids.get(layer)
    if (!grid) throw new Error(`Tiled: no tile layer named "${layer}"`)
    const w = Sprite.w[e]
    const h = Sprite.h[e]
    const ax = anchorX(e)
    const ay = anchorY(e)
    const blocked = { x: false, y: false }
    for (const axis of ['x', 'y'] as const) {
      const p = Position[axis]
      const cell = axis === 'x' ? tw : th
      let rest = axis === 'x' ? dx : dy
      while (rest !== 0 && !blocked[axis]) {
        const step = Math.max(-cell, Math.min(cell, rest))
        rest -= step
        p[e] += step
        const left = Position.x[e] - w * ax - grid.ox
        const top = Position.y[e] - h * ay - grid.oy
        const c0 = Math.floor((left + EPS) / tw)
        const c1 = Math.floor((left + w - EPS) / tw)
        const r0 = Math.floor((top + EPS) / th)
        const r1 = Math.floor((top + h - EPS) / th)
        // The nearest solid cell in the direction of travel.
        let hitAt = NaN
        for (let row = r0; row <= r1; row++)
          for (let col = c0; col <= c1; col++) {
            if (!solid(grid, col, row)) continue
            const at = axis === 'x' ? col : row
            if (Number.isNaN(hitAt) || (step > 0 ? at < hitAt : at > hitAt)) hitAt = at
          }
        if (Number.isNaN(hitAt)) continue
        blocked[axis] = true
        // Snap the box against that cell's face.
        if (axis === 'x') Position.x[e] = (step > 0 ? hitAt * tw - w : (hitAt + 1) * tw) + w * ax + grid.ox
        else Position.y[e] = (step > 0 ? hitAt * th - h : (hitAt + 1) * th) + h * ay + grid.oy
      }
    }
    return blocked
  }
  const size = iso ? { width: ((map.width + map.height) * tw) / 2, height: ((map.width + map.height) * th) / 2 } : { width: map.width * tw, height: map.height * th }
  const result: Tilemap = { ...size, tileWidth: tw, tileHeight: th, cols: map.width, rows: map.height, layers: Object.create(null), objects: [], tileAt, cellAt, cellCenter, moveAndCollide }
  /** Bottom-center of a cell in pixels. */
  const cellBottom = (col: number, row: number) =>
    iso ? { x: (col - row) * (tw / 2) + originX, y: (col + row + 2) * (th / 2) } : { x: col * tw + tw / 2, y: (row + 1) * th }
  let index = 0

  // Groups pass their offset and visibility down to their layers, like Tiled draws them.
  type Inherited = { ox: number; oy: number; visible: boolean }
  const visit = (layer: TiledLayer, parent: Inherited) => {
    if (layer.type === 'imagelayer') return
    const ox = parent.ox + (layer.offsetx ?? 0)
    const oy = parent.oy + (layer.offsety ?? 0)
    if (layer.type === 'group') {
      const inherited = { ox, oy, visible: parent.visible && layer.visible !== false }
      return layer.layers.forEach((child) => visit(child, inherited))
    }
    const z = baseZ + index++

    if (layer.type === 'objectgroup') {
      for (const o of layer.objects) {
        const properties = Object.fromEntries((o.properties ?? []).map((p) => [p.name, p.value]))
        // Isometric objects are stored in grid space where both axes are measured in tile heights.
        const x = iso ? (o.x / th - o.y / th) * (tw / 2) + originX : o.x
        const y = iso ? (o.x / th + o.y / th) * (th / 2) : o.y
        result.objects.push({ id: o.id, name: o.name, type: o.class ?? o.type ?? '', layer: layer.name, z, x: x + ox, y: y + oy, width: o.width, height: o.height, properties })
      }
      return
    }

    const data = layer.data as number[] // checked before spawning
    const entities = (result.layers[layer.name] ??= [])
    let grid = grids.get(layer.name)
    if (!grid) {
      grid = { cells: new Int32Array(map.width * map.height).fill(-1), generations: new Uint32Array(map.width * map.height), ox, oy }
      grids.set(layer.name, grid)
    }
    const { cells, generations } = grid
    data.forEach((raw, i) => {
      const gid = raw & GID_MASK
      if (!gid) return
      const tileset = sorted.find((t) => t.firstgid <= gid)
      if (!tileset) return
      const w = tileset.tileWidth ?? tw
      const h = tileset.tileHeight ?? th
      const bottom = cellBottom(i % layer.width, Math.floor(i / layer.width))
      const x = bottom.x + ox
      const y = bottom.y - h / 2 + oy
      const e =
        !parent.visible || layer.visible === false
          ? world.spawn([Position, { x, y, z }])
          : world.spawn(
              [Position, { x, y, z }],
              [Sprite, { w, h, texture: tileset.texture, frame: gid - tileset.firstgid, flipX: raw & FLIP_X ? 1 : 0, flipY: raw & FLIP_Y ? 1 : 0 }],
            )
      entities.push(e)
      cells[i] = e
      generations[i] = world.generation(e)
    })
  }

  // Check every tile layer before spawning anything, so a bad layer never leaves half a map in the world.
  const check = (layer: TiledLayer): void => {
    if (layer.type === 'group') return layer.layers.forEach(check)
    if (layer.type === 'tilelayer' && !Array.isArray(layer.data))
      throw new Error(`Tiled: layer "${layer.name}" uses ${layer.encoding} encoding; save the map with CSV layer format`)
  }
  map.layers.forEach(check)
  map.layers.forEach((layer) => visit(layer, { ox: 0, oy: 0, visible: true }))
  return result
}

/** A Tiled map loaded with its tilesets, ready to spawn: `loadTilemap` loads it once, every scene calls `spawn`. */
export interface TilemapAsset {
  readonly map: TiledMap
  readonly tilesets: LoadedTileset[]
  /** Spawns the map's tiles into the world (see `spawnTilemap`); call it in each scene, after `game.scene` cleared the world. */
  spawn(options?: { z?: number }): Tilemap
  /**
   * Fetches the map and its tilesets again; the next `spawn` uses them. The `ollin()` Vite plugin does this for you
   * when you save a map in Tiled during development, then restarts the scene.
   */
  reload(): Promise<void>
}

const json = async (url: URL, init?: RequestInit) => {
  const response = await fetch(url, init)
  if (!response.ok) throw new Error(`Tiled: could not load ${url.href} (HTTP ${response.status})`)
  return response.json()
}

/**
 * Fetches a Tiled JSON map and loads its tilesets as textures, without spawning anything: load each map once, then
 * spawn it in every scene that uses it (`game.scene` clears the world, so a restart spawns it again).
 * `const level = await loadTilemap(game, url)`, then `const map = level.spawn()` in the scene. `options.z` is the
 * default for `spawn`. Needs the `webgl2` plugin.
 */
export async function loadTilemap(game: Game, url: string, options?: { z?: number }): Promise<TilemapAsset> {
  const mapUrl = new URL(url, globalThis.location?.href)
  const renderer = game.get(Renderer)
  // no-cache revalidates, so a reload sees the file just saved in Tiled.
  const read = async (init?: RequestInit) => {
    const map: TiledMap = await (await fetch(mapUrl, init)).json()

    const tilesets = await Promise.all(
      map.tilesets.map(async (ref): Promise<LoadedTileset> => {
        let tileset = ref
        let base = mapUrl
        if (ref.source) {
          if (!ref.source.endsWith('.tsj') && !ref.source.endsWith('.json'))
            throw new Error(`Tiled: external tileset "${ref.source}" must be JSON (.tsj); export it as JSON or embed it in the map`)
          base = new URL(ref.source, mapUrl)
          tileset = { ...(await json(base, init)), firstgid: ref.firstgid }
        }
        if (!tileset.image) throw new Error('Tiled: image collection tilesets are not supported')
        const tileWidth = tileset.tilewidth ?? map.tilewidth
        const tileHeight = tileset.tileheight ?? map.tileheight
        const texture = await renderer.loadTexture(new URL(tileset.image, base).href, {
          frameWidth: tileWidth,
          frameHeight: tileHeight,
          margin: tileset.margin,
          spacing: tileset.spacing,
          filter: 'nearest',
        })
        return { firstgid: ref.firstgid, texture, tileWidth, tileHeight }
      }),
    )

    return { map, tilesets }
  }
  const asset: TilemapAsset = {
    ...(await read()),
    spawn: (spawnOptions = options) => spawnTilemap(game, asset.map, asset.tilesets, spawnOptions),
    reload: async () => void Object.assign(asset, await read({ cache: 'no-cache' })),
  }
  liveMaps.add({ game, asset })
  live.__ollinTilemapsChanged ??= reloadMaps
  return asset
}

// Live map editing: the ollin() Vite plugin calls this hook (dev server only) when a .tmj or .tsj file changes. Every
// loaded map fetches itself again and each game restarts its scene, so the edit shows without reloading the page.
// ponytail: reloads every map, not just the one saved, and a changed tileset image keeps its cached texture.
const liveMaps = new Set<{ game: Game; asset: TilemapAsset }>()
const live = globalThis as { __ollinTilemapsChanged?: () => Promise<void> }
const reloadMaps = async () => {
  await Promise.all([...liveMaps].map(({ asset }) => asset.reload()))
  for (const game of new Set([...liveMaps].map((m) => m.game))) await game.restart()
}