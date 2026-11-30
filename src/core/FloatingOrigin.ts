/**
 * Keeps the play area near (0, 0, 0).
 *
 * Rapier and the GPU use 32-bit floats: at 10 km from the origin a float only resolves
 * ~1 mm, and things start to jitter. So we keep a 64-bit `offset` (plain JS numbers) and
 * when the car strays more than `threshold` metres from the render origin, we move the
 * origin to the car and shift everything back by the same amount.
 *
 *   world position = render position + offset
 */
export class FloatingOrigin {
    offsetX = 0;
    offsetZ = 0;
    shifts = 0;
    readonly threshold: number;

    constructor(threshold: number) {
        this.threshold = threshold;
    }

    toWorldX(renderX: number): number { return renderX + this.offsetX; }
    toWorldZ(renderZ: number): number { return renderZ + this.offsetZ; }
    toRenderX(worldX: number): number { return worldX - this.offsetX; }
    toRenderZ(worldZ: number): number { return worldZ - this.offsetZ; }

    /**
     * If the render-space point is too far out, move the origin to it.
     * Returns the shift (subtract it from every render-space position), or null.
     */
    check(renderX: number, renderZ: number): { dx: number; dz: number } | null {
        if (Math.hypot(renderX, renderZ) < this.threshold) return null;
        // Whole metres keep the offsets tidy; any value would work.
        const dx = Math.round(renderX);
        const dz = Math.round(renderZ);
        this.offsetX += dx;
        this.offsetZ += dz;
        this.shifts++;
        return { dx, dz };
    }
}
