// Static HTML for the Convert Mesh to Solid panel. Asset UI inserts these strings as-is.
export const MESH_CONVERT_FIELDS = `<label class="mesh-convert-row">Mesh<input id="asset-convert-body" type="text" readonly></label>
<label class="mesh-convert-row">Detail<select id="asset-convert-detail">
<option value="balanced" selected>Balanced (recommended)</option>
<option value="fast">Faster editing</option>
<option value="preserve">Preserve original</option>
<option value="custom">Custom</option>
</select></label>
<div id="asset-convert-settings" class="mesh-convert-settings">
<label>Simplification error estimate (mm)<input id="asset-convert-error" type="number" inputmode="decimal" max="5" step="any"></label>
<label>Target triangles<input id="asset-convert-target" type="number" inputmode="numeric" min="12" max="20000" step="1"></label>
</div>
<button type="button" id="asset-convert-preview" class="mesh-convert-preview">Preview</button>
<div class="mesh-convert-help">
<p class="analysis-note">The error is an estimate, not a guaranteed dimensional tolerance. Fewer triangles can make editing faster, but the target may not be reached at the chosen error, and small features may change.</p>
<p class="analysis-note">The original mesh is kept in the project, and Undo reverses the conversion. Changing the detail later may require reselecting downstream faces.</p>
</div>
`;

export const MESH_CONVERT_RESULTS = `<dl class="asset-facts mesh-convert-results">
<dt>Input triangles</dt><dd data-fact="input-triangles"></dd>
<dt>Output triangles</dt><dd data-fact="output-triangles"></dd>
<dt class="mesh-convert-faces">Resulting solid faces</dt><dd class="mesh-convert-faces" data-fact="converted-faces"></dd>
<dt>Volume</dt><dd data-fact="converted-volume"></dd>
<dt>Estimated error</dt><dd data-fact="estimated-error"></dd>
<dt>Volume change</dt><dd data-fact="volume-change"></dd>
<dt>Conversion time</dt><dd data-fact="conversion-time"></dd>
</dl>
`;

export const MESH_CONVERT_HELP = `<div class="mesh-convert-help">
<p class="analysis-note">Turns this mesh into a solid so you can split it, move the pieces, extend them and join them back together.</p>
<p class="analysis-note">Only a closed, consistently oriented manifold mesh can be converted. Coplanar triangles merge into one face; curved surfaces stay faceted. The original design history is not recovered.</p>
<p class="analysis-note">Up to 20,000 triangles can be converted, with validation kept within a fixed limit. A refusal leaves the original mesh intact. Undo reverses a conversion.</p>
</div>
`;
