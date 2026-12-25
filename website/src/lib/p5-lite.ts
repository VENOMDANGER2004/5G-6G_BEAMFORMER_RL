// p5.js with only the parts the pond uses. The full package also has 3D, sound
// and input helpers and more, and is almost three times the size.
import type P5 from "p5";
// @ts-expect-error the parts ship without their own types
import p5 from "p5/core";
// @ts-expect-error see above
import accessibility from "p5/accessibility";
// @ts-expect-error see above
import color from "p5/color";
// @ts-expect-error see above
import image from "p5/image";
// @ts-expect-error see above
import math from "p5/math";
// @ts-expect-error see above
import shape from "p5/shape";
// @ts-expect-error see above
import utilities from "p5/utilities";

for (const part of [math, shape, accessibility, color, image, utilities]) part(p5);

export default p5 as typeof P5;
