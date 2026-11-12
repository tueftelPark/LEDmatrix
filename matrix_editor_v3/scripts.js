// LED Matrix Editor — Vanilla JS, keine externen Abhängigkeiten
(function () {
    'use strict';

    // ---------- kleine Cookie-Helfer (ersetzen js-cookie) ----------
    var Cookies = {
        set: function (name, value) {
            document.cookie = encodeURIComponent(name) + '=' + encodeURIComponent(value) + '; path=/; max-age=' + (60 * 60 * 24 * 365);
        },
        get: function (name) {
            var match = document.cookie.match(new RegExp('(?:^|; )' + encodeURIComponent(name) + '=([^;]*)'));
            return match ? decodeURIComponent(match[1]) : undefined;
        }
    };

    document.addEventListener('DOMContentLoaded', function () {

        var $frames = document.getElementById('frames');
        var $hexInput = document.getElementById('hex-input');
        var $insertButton = document.getElementById('insert-button');
        var $deleteButton = document.getElementById('delete-button');
        var $updateButton = document.getElementById('update-button');
        var $output = document.getElementById('output');
        var $byteArraysCheckbox = document.getElementById('images-as-byte-arrays');
        var body = document.body;

        var $leds, $cols, $rows;
        var global_now_color = 0;
        var savedHashState;
        var playInterval;

        // ---------- HTML-Generatoren ----------
        var generator = {
            tableCols: function () {
                var out = ['<table id="cols-list"><tr>'];
                for (var i = 1; i < 9; i++) {
                    out.push('<td class="item" data-col="' + i + '">' + i + '</td>');
                }
                out.push('</tr></table>');
                return out.join('');
            },
            tableRows: function () {
                var out = ['<table id="rows-list">'];
                for (var i = 1; i < 9; i++) {
                    out.push('<tr><td class="item" data-row="' + i + '">' + i + '</td></tr>');
                }
                out.push('</table>');
                return out.join('');
            },
            tableLeds: function () {
                var out = ['<table id="leds-matrix">'];
                for (var i = 1; i < 9; i++) {
                    out.push('<tr>');
                    for (var j = 1; j < 9; j++) {
                        out.push('<td class="item colors-255" data-row="' + i + '" data-col="' + j + '" data-color="255"></td>');
                    }
                    out.push('</tr>');
                }
                out.push('</table>');
                return out.join('');
            },
            colorPicker: function () {
                var out = ['<div id="color-picker">'];
                for (var i = 0; i < 256; i++) {
                    out.push('<span class="picker color-' + i + '" color-number="' + i + '"></span>');
                }
                out.push('</div>');
                return out.join('');
            }
        };

        // ---------- Konvertierung Pattern <-> Code ----------
        var converter = {
            patternToFrame: function (pattern) {
                var out = ['<table class="frame" draggable="true" data-hex="' + pattern + '">'];
                for (var i = 0; i < 8; i++) {
                    var uint64 = pattern.substr(16 * i, 16);
                    out.push('<tr>');
                    for (var j = 0; j < 8; j++) {
                        var uint8 = uint64.substr(2 * j, 2);
                        var color = parseInt(uint8, 16);
                        out.push('<td class="item color-' + color + '"></td>');
                    }
                    out.push('</tr>');
                }
                out.push('</table>');
                return out.join('');
            },
            patternsToCodeUint64Array: function (patterns) {
                var out = ['uint64_t example[] = {\n\n'];
                for (var i = 0; i < patterns.length; i++) {
                    for (var j = 0; j < 8; j++) {
                        var uint64 = patterns[i].substr(j * 16, 16);
                        out.push('  0x');
                        for (var k = 0; k < 8; k++) {
                            out.push(uint64.substr(k * 2, 2));
                        }
                        out.push(',\n');
                    }
                    out.push(' \n');
                }
                out.pop();
                out.pop();
                out.push('\n};\n');
                return out.join('');
            },
            patternsToCodeUint8Array: function (patterns) {
                var out = ['uint8_t example[] = {\n'];
                for (var i = 0; i < patterns.length; i++) {
                    for (var j = 0; j < 8; j++) {
                        var uint8x8 = patterns[i].substr(j * 16, 16);
                        out.push('    ');
                        for (var k = 0; k < 8; k++) {
                            var uint8 = uint8x8.substr(k * 2, 2);
                            out.push('0x');
                            out.push(uint8);
                            out.push(',');
                        }
                        out.push(' \n');
                    }
                    out.push(' \n');
                }
                out.pop();
                out.pop();
                out.pop();
                out.push('\n};\n');
                return out.join('');
            },
            fixPattern: function (pattern) {
                pattern = (pattern || '').replace(/0x/gi, '');
                return pattern.replace(/[^0-9a-fA-F]/g, '').toLowerCase();
            },
            fixPatterns: function (patterns) {
                for (var i = 0; i < patterns.length; i++) {
                    patterns[i] = converter.fixPattern(patterns[i]);
                }
                return patterns;
            },
            // Liest gespeicherten oder in einen Sketch eingefügten Code wieder ein.
            // Bewusst tolerant: Kommentare, Array-Name, PROGMEM, Zahlenformat
            // (uint64 = 1 Zahl pro Zeile, uint8 = 1 Zahl pro LED) sind egal.
            codeToPatterns: function (text) {
                text = String(text || '');

                // Bildrate aus "// Bildrate: 500 ms" oder "int bildrate = 600;"
                var delay = null;
                var delayMatch = text.match(/bildrate\s*[:=]\s*(\d+)/i);
                if (delayMatch) delay = parseInt(delayMatch[1], 10);

                // Kommentare entfernen (z. B. "0x01 = Rot" im Kopf der Übungs-Sketches)
                var code = text
                    .replace(/\/\*[\s\S]*?\*\//g, ' ')
                    .replace(/\/\/[^\n]*/g, ' ');

                // Erstes Array "name[...] = { ... }", das Hex-Zahlen enthält.
                // Ohne Array-Klammern (z. B. "Animation kopieren") zählt der ganze Text.
                var body = code;
                var arrayRe = /\[[^\]]*\]\s*(?:PROGMEM\s*)?=\s*\{([^}]*)\}/g;
                var m;
                while ((m = arrayRe.exec(code)) !== null) {
                    if (/0x[0-9a-f]/i.test(m[1])) {
                        body = m[1];
                        break;
                    }
                }

                var numbers = [];
                var numRe = /0x([0-9a-f]+)/gi;
                while ((m = numRe.exec(body)) !== null) {
                    numbers.push(m[1].toLowerCase());
                }
                if (!numbers.length) {
                    return { patterns: [], format: null, delay: delay, padded: false };
                }

                var isUint64 = numbers.some(function (n) { return n.length > 2; });
                var width = isUint64 ? 16 : 2;
                var hex = numbers.map(function (n) {
                    n = ('0000000000000000' + n).slice(-width);
                    return n;
                }).join('');

                var patterns = [];
                var padded = false;
                for (var i = 0; i < hex.length; i += 128) {
                    var p = hex.substr(i, 128);
                    if (p.length < 128) {
                        p = p + 'f'.repeat(128 - p.length);
                        padded = true;
                    }
                    patterns.push(p);
                }
                return {
                    patterns: patterns,
                    format: isUint64 ? 'uint64' : 'uint8',
                    delay: delay,
                    padded: padded
                };
            }
        };

        function htmlToElement(html) {
            var tmp = document.createElement('template');
            tmp.innerHTML = html.trim();
            return tmp.content.firstChild;
        }

        function makeFrameElement(pattern) {
            pattern = converter.fixPattern(pattern);
            var el = htmlToElement(converter.patternToFrame(pattern));
            el.addEventListener('click', onFrameClick);
            attachDragHandlers(el);
            return el;
        }

        // ---------- LED-Matrix <-> Hex ----------
        // ---------- Automatisches Speichern (localStorage) ----------
        var AUTOSAVE_KEY = 'tueftelpark-led-autosave';

        function autoSave() {
            try {
                var data = {
                    patterns: framesToPatterns(),
                    canvas: converter.fixPattern($hexInput.value)
                };
                localStorage.setItem(AUTOSAVE_KEY, JSON.stringify(data));
            } catch (e) { /* ignore */ }
        }

        function ledsToHex() {
            var out = [];
            for (var i = 1; i < 9; i++) {
                var byte = [];
                for (var j = 1; j < 9; j++) {
                    byte.push(getColors(i, j));
                }
                out.push(byte);
            }
            $hexInput.value = out.join(',');
            autoSave();
        }

        function getColors(i, j) {
            var cell = $leds.querySelector('[data-row="' + i + '"][data-col="' + j + '"]');
            var temp_color = parseInt(cell.getAttribute('data-color'), 10);
            if (isNaN(temp_color)) temp_color = 255;
            return '0x' + ('00' + temp_color.toString(16)).slice(-2);
        }

        function hexInputToLeds() {
            var val = getInputHexValue();
            for (var i = 1; i < 9; i++) {
                for (var j = 1; j < 9; j++) {
                    var raw = val.substr(((i - 1) * 16 + (j - 1) * 2), 2);
                    var n = parseInt(raw, 16);
                    if (isNaN(n)) n = 255;
                    var temp_color = n.toString();
                    var cell = $leds.querySelector('[data-row="' + i + '"][data-col="' + j + '"]');
                    var wasActive = cell.classList.contains('active');
                    cell.setAttribute('data-color', temp_color);
                    cell.className = 'item ' + (wasActive ? 'active ' : '') + 'color-' + temp_color;
                }
            }
            autoSave();
        }

        function printArduinoCode(patterns) {
            if (patterns.length) {
                var code;
                if ($byteArraysCheckbox.checked) {
                    code = converter.patternsToCodeUint8Array(patterns);
                } else {
                    code = converter.patternsToCodeUint64Array(patterns);
                }
                $output.value = code;
            } else {
                $output.value = '';
            }
        }

        // ---------- Rohdaten ohne "uint64_t ... = { ... };"-Klammern ----------
        function getRawCode(patterns) {
            if (!patterns.length) return '';
            var byteMode = $byteArraysCheckbox.checked;
            var prefix = byteMode ? 'uint8_t example[] = {\n' : 'uint64_t example[] = {\n\n';
            var suffix = '\n};\n';
            var code = byteMode
                ? converter.patternsToCodeUint8Array(patterns)
                : converter.patternsToCodeUint64Array(patterns);
            return code.slice(prefix.length, code.length - suffix.length);
        }

        function copyToClipboard(text, $button) {
            function showCopied() {
                if (!$button) return;
                var original = $button.textContent;
                $button.textContent = '✓ kopiert';
                $button.classList.add('copied');
                setTimeout(function () {
                    $button.textContent = original;
                    $button.classList.remove('copied');
                }, 1500);
            }

            if (navigator.clipboard && navigator.clipboard.writeText) {
                navigator.clipboard.writeText(text).then(showCopied, function () {
                    fallbackCopy(text);
                    showCopied();
                });
            } else {
                fallbackCopy(text);
                showCopied();
            }
        }

        function fallbackCopy(text) {
            var $tmp = document.createElement('textarea');
            $tmp.value = text;
            $tmp.style.position = 'fixed';
            $tmp.style.opacity = '0';
            document.body.appendChild($tmp);
            $tmp.focus();
            $tmp.select();
            try {
                document.execCommand('copy');
            } catch (e) { /* ignore */ }
            document.body.removeChild($tmp);
        }

        function framesToPatterns() {
            var out = [];
            $frames.querySelectorAll('.frame').forEach(function (f) {
                out.push(f.getAttribute('data-hex'));
            });
            return out;
        }

        function updateFrameCount(count) {
            var $count = document.getElementById('frame-count');
            $count.textContent = count + (count === 1 ? ' Bild' : ' Bilder');
        }

        function saveState() {
            var patterns = framesToPatterns();
            printArduinoCode(patterns);
            updateFrameCount(patterns.length);
            savedHashState = patterns.join('|');
            window.location.hash = savedHashState;
            autoSave();
        }

        function patternToHexInputValue(pattern) {
            var out = [];
            for (var i = 0; i < 8; i++) {
                var uint64 = pattern.substr(16 * i, 16);
                for (var j = 0; j < 8; j++) {
                    out.push('0x');
                    out.push(uint64.substr(2 * j, 2));
                    out.push(',');
                }
            }
            out.pop();
            return out.join('');
        }

        function loadState() {
            savedHashState = window.location.hash.slice(1);
            $frames.innerHTML = '';
            var frame;
            var rawPatterns = savedHashState.split('|');
            var patterns = [];
            for (var i = 0; i < rawPatterns.length; i++) {
                var p = converter.fixPattern(rawPatterns[i]);
                if (p !== '') {
                    patterns.push(p);
                }
            }

            for (var i2 = 0; i2 < patterns.length; i2++) {
                frame = makeFrameElement(patterns[i2]);
                $frames.appendChild(frame);
            }
            updateFrameCount(patterns.length);

            var data;
            if (frame) {
                frame.classList.add('selected');
                data = frame.getAttribute('data-hex');
            } else {
                data = 'ff'.repeat(64);
            }

            $hexInput.value = patternToHexInputValue(data);
            printArduinoCode(patterns);
            hexInputToLeds();
        }

        function rebuildFramesFromPatterns(patterns) {
            $frames.innerHTML = '';
            var firstFrame;
            for (var i = 0; i < patterns.length; i++) {
                var f = makeFrameElement(patterns[i]);
                $frames.appendChild(f);
                if (i === 0) firstFrame = f;
            }
            if (firstFrame) {
                firstFrame.classList.add('selected');
                $hexInput.value = patternToHexInputValue(firstFrame.getAttribute('data-hex'));
            } else {
                $hexInput.value = patternToHexInputValue('ff'.repeat(64));
            }
            processToSave($frames.querySelector('.frame.selected'));
            hexInputToLeds();
        }

        function getInputHexValue() {
            return converter.fixPattern($hexInput.value);
        }

        function onFrameClick() {
            $hexInput.value = patternToHexInputValue(this.getAttribute('data-hex'));
            processToSave(this);
            hexInputToLeds();
        }

        function processToSave(focusToFrame) {
            var selected = $frames.querySelector('.frame.selected');
            if (selected) selected.classList.remove('selected');

            if (focusToFrame) {
                focusToFrame.classList.add('selected');
                $deleteButton.removeAttribute('disabled');
                $updateButton.removeAttribute('disabled');
            } else {
                $deleteButton.setAttribute('disabled', 'disabled');
                $updateButton.setAttribute('disabled', 'disabled');
            }
            saveState();
        }

        function dataToPatterns(data) {
            var out = [];
            for (var i = 0; i < 64; i++) {
                out.push('0x');
                out.push(data.substr(i * 2, 2));
                out.push(',');
            }
            out.pop();
            return out.join('');
        }

        // ---------- natives Drag & Drop (ersetzt jQuery UI sortable) ----------
        var draggedEl = null;

        function attachDragHandlers(el) {
            el.addEventListener('dragstart', function () {
                draggedEl = el;
                el.classList.add('dragging');
            });
            el.addEventListener('dragend', function () {
                el.classList.remove('dragging');
                draggedEl = null;
                saveState();
            });
            el.addEventListener('dragover', function (e) {
                e.preventDefault();
                if (!draggedEl || draggedEl === el) return;
                var rect = el.getBoundingClientRect();
                var before = (e.clientX - rect.left) < rect.width / 2;
                $frames.insertBefore(draggedEl, before ? el : el.nextSibling);
            });
        }

        $frames.addEventListener('dragover', function (e) {
            e.preventDefault();
        });

        // ---------- Build DOM: Matrix, Header, Farbwähler ----------
        document.getElementById('cols-container').innerHTML = generator.tableCols();
        document.getElementById('rows-container').innerHTML = generator.tableRows();
        document.getElementById('leds-container').innerHTML = generator.tableLeds();
        document.getElementById('color-container').innerHTML = generator.colorPicker();

        $cols = document.getElementById('cols-list');
        $rows = document.getElementById('rows-list');
        $leds = document.getElementById('leds-matrix');
        var $picker = document.getElementById('color-picker');

        // ---------- Pipette ----------
        var pipetteActive = false;
        var $pipetteButton = document.getElementById('pipette-button');

        function setPipetteActive(active) {
            pipetteActive = active;
            $pipetteButton.classList.toggle('active', active);
            $leds.classList.toggle('pipette-mode', active);
        }

        $pipetteButton.addEventListener('click', function () {
            setPipetteActive(!pipetteActive);
        });

        // ---------- Malen: Klick halten und über Felder ziehen ----------
        var isPainting = false;
        var paintMode = null; // 'draw' oder 'erase'

        function paintCell(item, mode) {
            if (mode === 'draw') {
                item.className = 'item active color-' + global_now_color;
                item.setAttribute('data-color', String(global_now_color));
            } else {
                item.className = 'color-255 item';
                item.setAttribute('data-color', '255');
            }
        }

        document.addEventListener('mouseup', function () {
            if (isPainting) {
                isPainting = false;
                ledsToHex();
            }
        });

        $leds.querySelectorAll('.item').forEach(function (item) {
            item.addEventListener('mousedown', function () {
                if (pipetteActive) {
                    var picked = parseInt(this.getAttribute('data-color'), 10);
                    if (!isNaN(picked) && picked !== 255) {
                        setDrawColor(picked);
                    }
                    setPipetteActive(false);
                    return;
                }
                var wasActive = this.classList.contains('active');
                paintMode = wasActive ? 'erase' : 'draw';
                paintCell(this, paintMode);
                isPainting = true;
                ledsToHex();
            });

            item.addEventListener('mouseenter', function () {
                if (!isPainting || pipetteActive) return;
                paintCell(this, paintMode);
                ledsToHex();
            });
        });

        function itemFromTouch(touch) {
            var el = document.elementFromPoint(touch.clientX, touch.clientY);
            if (el && el.classList && el.classList.contains('item') && $leds.contains(el)) {
                return el;
            }
            return null;
        }

        $leds.addEventListener('touchstart', function (e) {
            var el = itemFromTouch(e.touches[0]);
            if (el) {
                e.preventDefault();
                el.dispatchEvent(new MouseEvent('mousedown'));
            }
        }, { passive: false });

        $leds.addEventListener('touchmove', function (e) {
            if (!isPainting) return;
            var el = itemFromTouch(e.touches[0]);
            if (el) {
                e.preventDefault();
                el.dispatchEvent(new MouseEvent('mouseenter'));
            }
        }, { passive: false });

        document.addEventListener('touchend', function () {
            if (isPainting) {
                isPainting = false;
                ledsToHex();
            }
        });

        // ---------- Shift-Buttons ----------
        document.getElementById('shift-up-button').addEventListener('click', function () {
            var val = getInputHexValue();
            var out = [];
            for (var i = 1; i < 8; i++) {
                out.push(val.substr(i * 16, 16));
            }
            out.push('ffffffffffffffff');
            val = out.join('');
            $hexInput.value = dataToPatterns(val);
            hexInputToLeds();
        });

        document.getElementById('shift-down-button').addEventListener('click', function () {
            var val = getInputHexValue();
            var out = ['ffffffffffffffff'];
            for (var i = 0; i < 7; i++) {
                out.push(val.substr(i * 16, 16));
            }
            val = out.join('');
            $hexInput.value = dataToPatterns(val);
            hexInputToLeds();
        });

        document.getElementById('shift-right-button').addEventListener('click', function () {
            var val = getInputHexValue();
            var out = [];
            for (var i = 0; i < 8; i++) {
                var uint64 = val.substr(i * 16, 16);
                uint64 = ('ff' + uint64).substr(0, 16);
                out.push(uint64);
            }
            val = out.join('');
            $hexInput.value = dataToPatterns(val);
            hexInputToLeds();
        });

        document.getElementById('shift-left-button').addEventListener('click', function () {
            var val = getInputHexValue();
            var out = [];
            for (var i = 0; i < 8; i++) {
                var uint64 = val.substr(i * 16, 16);
                uint64 = (uint64 + 'ff').substr(-16);
                out.push(uint64);
            }
            val = out.join('');
            $hexInput.value = dataToPatterns(val);
            hexInputToLeds();
        });

        // ---------- Spalten-/Zeilen-Header ----------
        $cols.querySelectorAll('.item').forEach(function (item) {
            item.addEventListener('mousedown', function () {
                var col = this.getAttribute('data-col');
                var cells = $leds.querySelectorAll('.item[data-col="' + col + '"]');
                var willActivate = !cells[0].classList.contains('active');
                cells.forEach(function (cell) {
                    if (willActivate) {
                        cell.className = 'item active color-' + global_now_color;
                        cell.setAttribute('data-color', String(global_now_color));
                    } else {
                        cell.className = 'color-255 item';
                        cell.setAttribute('data-color', '255');
                    }
                });
                ledsToHex();
            });
        });

        $rows.querySelectorAll('.item').forEach(function (item) {
            item.addEventListener('mousedown', function () {
                var row = this.getAttribute('data-row');
                var cells = $leds.querySelectorAll('.item[data-row="' + row + '"]');
                var willActivate = !cells[0].classList.contains('active');
                cells.forEach(function (cell) {
                    if (willActivate) {
                        cell.className = 'item active color-' + global_now_color;
                        cell.setAttribute('data-color', String(global_now_color));
                    } else {
                        cell.className = 'color-255 item';
                        cell.setAttribute('data-color', '255');
                    }
                });
                ledsToHex();
            });
        });

        $hexInput.addEventListener('keyup', hexInputToLeds);

        // ---------- Insert / Update / Delete ----------
        $deleteButton.addEventListener('click', function () {
            var $selectedFrame = $frames.querySelector('.frame.selected');
            if (!$selectedFrame) return;
            var $nextFrame = $selectedFrame.nextElementSibling || $selectedFrame.previousElementSibling;

            $selectedFrame.remove();

            if ($nextFrame) {
                $hexInput.value = $nextFrame.getAttribute('data-hex');
            }
            processToSave($nextFrame);
            hexInputToLeds();
        });

        $insertButton.addEventListener('click', function () {
            var $newFrame = makeFrameElement(getInputHexValue());
            var $selectedFrame = $frames.querySelector('.frame.selected');

            if ($selectedFrame) {
                $selectedFrame.insertAdjacentElement('afterend', $newFrame);
            } else {
                $frames.appendChild($newFrame);
            }
            processToSave($newFrame);
        });

        $updateButton.addEventListener('click', function () {
            var $newFrame = makeFrameElement(getInputHexValue());
            var $selectedFrame = $frames.querySelector('.frame.selected');

            if ($selectedFrame) {
                $selectedFrame.replaceWith($newFrame);
            } else {
                $frames.appendChild($newFrame);
            }
            processToSave($newFrame);
        });

        document.getElementById('clear-button').addEventListener('click', function () {
            $hexInput.value = patternToHexInputValue('ff'.repeat(64));
            hexInputToLeds();
        });

        // ---------- Drehen & Spiegeln ----------
        function transformMatrix(mapCell) {
            var hex = getInputHexValue();
            var grid = [];
            for (var r = 0; r < 8; r++) {
                grid.push([]);
                for (var c = 0; c < 8; c++) {
                    grid[r].push(hex.substr(r * 16 + c * 2, 2));
                }
            }
            var out = [];
            for (var r2 = 0; r2 < 8; r2++) {
                for (var c2 = 0; c2 < 8; c2++) {
                    out.push(mapCell(grid, r2, c2));
                }
            }
            $hexInput.value = patternToHexInputValue(out.join(''));
            hexInputToLeds();
        }

        document.getElementById('rotate-left-button').addEventListener('click', function () {
            transformMatrix(function (grid, r, c) {
                return grid[c][7 - r];
            });
        });

        document.getElementById('rotate-right-button').addEventListener('click', function () {
            transformMatrix(function (grid, r, c) {
                return grid[7 - c][r];
            });
        });

        document.getElementById('mirror-h-button').addEventListener('click', function () {
            transformMatrix(function (grid, r, c) {
                return grid[r][7 - c];
            });
        });

        document.getElementById('mirror-v-button').addEventListener('click', function () {
            transformMatrix(function (grid, r, c) {
                return grid[7 - r][c];
            });
        });

        $byteArraysCheckbox.addEventListener('change', function () {
            printArduinoCode(framesToPatterns());
        });

        document.getElementById('copy-image-button').addEventListener('click', function () {
            var pattern = getInputHexValue();
            var text = getRawCode([pattern]);
            copyToClipboard(text, this);
        });

        document.getElementById('copy-animation-button').addEventListener('click', function () {
            var text = getRawCode(framesToPatterns());
            copyToClipboard(text, this);
        });

        document.getElementById('save-code-button').addEventListener('click', function () {
            var patterns = framesToPatterns();
            if (!patterns.length) return;
            var byteMode = $byteArraysCheckbox.checked;
            var code = byteMode
                ? converter.patternsToCodeUint8Array(patterns)
                : converter.patternsToCodeUint64Array(patterns);
            var delayMs = parseInt(document.getElementById('play-delay-input').value, 10) || 500;
            code = '// Bildrate: ' + delayMs + ' ms\n' + code;
            var blob = new Blob([code], { type: 'text/plain' });
            var url = URL.createObjectURL(blob);
            var $a = document.createElement('a');
            $a.href = url;
            $a.download = 'led-matrix-code.h';
            document.body.appendChild($a);
            $a.click();
            document.body.removeChild($a);
            setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
        });

        // ---------- Datei öffnen (Import gespeicherter Animationen) ----------
        var $openInput = document.getElementById('open-code-input');

        function showImportToast(message, isError) {
            var $old = document.getElementById('import-toast');
            if ($old) $old.remove();
            var $toast = document.createElement('div');
            $toast.id = 'import-toast';
            if (isError) $toast.classList.add('error');
            $toast.textContent = message;
            document.body.appendChild($toast);
            setTimeout(function () {
                $toast.classList.add('fade-out');
                setTimeout(function () { $toast.remove(); }, 600);
            }, isError ? 7000 : 4000);
        }

        function importCode(text, fileName) {
            var result = converter.codeToPatterns(text);
            if (!result.patterns.length) {
                showImportToast('In „' + fileName + '“ wurden keine Bilder gefunden.', true);
                return;
            }
            if (framesToPatterns().length &&
                !window.confirm('Die aktuelle Animation wird durch „' + fileName + '“ ersetzt. Fortfahren?')) {
                return;
            }

            $byteArraysCheckbox.checked = (result.format === 'uint8');
            if (result.delay) {
                document.getElementById('play-delay-input').value = Math.max(100, result.delay);
            }
            rebuildFramesFromPatterns(result.patterns);

            var n = result.patterns.length;
            var msg = '✓ ' + n + (n === 1 ? ' Bild' : ' Bilder') + ' aus „' + fileName + '“ geladen';
            if (result.padded) {
                msg += ' – das letzte Bild war unvollständig und wurde mit dunklen LEDs aufgefüllt';
            }
            showImportToast(msg, false);
        }

        function importFile(file) {
            if (!file) return;
            if (file.size > 1024 * 1024) {
                showImportToast('Die Datei „' + file.name + '“ ist zu gross.', true);
                return;
            }
            var reader = new FileReader();
            reader.onload = function () {
                importCode(reader.result, file.name);
            };
            reader.onerror = function () {
                showImportToast('Die Datei „' + file.name + '“ konnte nicht gelesen werden.', true);
            };
            reader.readAsText(file);
        }

        document.getElementById('open-code-button').addEventListener('click', function () {
            $openInput.click();
        });

        $openInput.addEventListener('change', function () {
            importFile(this.files && this.files[0]);
            this.value = ''; // gleiche Datei nochmals wählbar
        });

        // Datei irgendwo auf die Seite ziehen (Bilderleiste wird hervorgehoben)
        function isFileDrag(e) {
            return e.dataTransfer && Array.prototype.indexOf.call(e.dataTransfer.types || [], 'Files') !== -1;
        }

        document.addEventListener('dragover', function (e) {
            if (!isFileDrag(e)) return;
            e.preventDefault();
            e.dataTransfer.dropEffect = 'copy';
            $frames.classList.add('drop-target');
        });

        document.addEventListener('dragleave', function (e) {
            if (!isFileDrag(e)) return;
            if (!e.relatedTarget) $frames.classList.remove('drop-target');
        });

        document.addEventListener('drop', function (e) {
            if (!isFileDrag(e)) return;
            e.preventDefault();
            $frames.classList.remove('drop-target');
            importFile(e.dataTransfer.files && e.dataTransfer.files[0]);
        });

        // ---------- Matrix-Toggle (alles an/aus) ----------
        var $matrixToggle = document.getElementById('matrix-toggle');
        $matrixToggle.addEventListener('mouseenter', function () {
            $cols.querySelectorAll('.item').forEach(function (i) { i.classList.add('hover'); });
            $rows.querySelectorAll('.item').forEach(function (i) { i.classList.add('hover'); });
        });
        $matrixToggle.addEventListener('mouseleave', function () {
            $cols.querySelectorAll('.item').forEach(function (i) { i.classList.remove('hover'); });
            $rows.querySelectorAll('.item').forEach(function (i) { i.classList.remove('hover'); });
        });
        $matrixToggle.addEventListener('mousedown', function () {
            var items = $leds.querySelectorAll('.item');
            var willActivate = !items[0].classList.contains('active');
            items.forEach(function (item) {
                if (willActivate) {
                    item.className = 'item active color-' + global_now_color;
                    item.setAttribute('data-color', String(global_now_color));
                } else {
                    item.className = 'color-255 item';
                    item.setAttribute('data-color', '255');
                }
            });
            ledsToHex();
        });

        // ---------- Themes ----------
        document.getElementById('circuit-theme').addEventListener('click', function () {
            if (body.classList.contains('circuit-theme')) {
                body.classList.remove('circuit-theme');
                Cookies.set('page-theme', 'plain-theme');
            } else {
                body.classList.add('circuit-theme');
                Cookies.set('page-theme', 'circuit-theme');
            }
        });

        // ---------- Meine Filme (6 Speicherplätze für ganze Animationen) ----------
        var MOVIES_KEY = 'tueftelpark-led-movies';

        function loadMovies() {
            var movies = [null, null, null, null, null, null];
            try {
                var raw = localStorage.getItem(MOVIES_KEY);
                if (raw) {
                    var parsed = JSON.parse(raw);
                    if (Array.isArray(parsed)) {
                        for (var i = 0; i < 6; i++) {
                            movies[i] = Array.isArray(parsed[i]) ? parsed[i] : null;
                        }
                    }
                }
            } catch (e) { /* ignore */ }
            return movies;
        }

        var movies = loadMovies();

        function saveMovies() {
            try {
                localStorage.setItem(MOVIES_KEY, JSON.stringify(movies));
            } catch (e) { /* ignore */ }
        }

        function renderMovieSlots() {
            for (var i = 0; i < 6; i++) {
                var $slot = document.getElementById('movie-slot-' + (i + 1));
                if (!$slot) continue;
                var filled = movies[i] !== null;
                $slot.classList.toggle('filled', filled);
                $slot.title = filled
                    ? ('Film ' + (i + 1) + ' laden (Rechtsklick: löschen)')
                    : ('Aktuelle Animation als Film ' + (i + 1) + ' speichern');
            }
        }

        document.querySelectorAll('.movie-slot').forEach(function (el) {
            var idx = parseInt(el.getAttribute('data-slot'), 10);

            el.addEventListener('click', function () {
                if (movies[idx] === null) {
                    var patterns = framesToPatterns();
                    if (!patterns.length) return;
                    movies[idx] = patterns;
                    saveMovies();
                    renderMovieSlots();
                } else {
                    rebuildFramesFromPatterns(movies[idx].slice());
                }
            });

            el.addEventListener('contextmenu', function (e) {
                e.preventDefault();
                if (movies[idx] !== null && window.confirm('Film ' + (idx + 1) + ' wirklich löschen?')) {
                    movies[idx] = null;
                    saveMovies();
                    renderMovieSlots();
                }
            });
        });

        function setDrawColor(colorNumber) {
            global_now_color = colorNumber;
            document.getElementById('color-show').className = 'color-' + global_now_color;
            document.getElementById('color-word').innerHTML = '0x' + ('00' + global_now_color.toString(16)).slice(-2);
        }

        $picker.querySelectorAll('.picker').forEach(function (el) {
            el.addEventListener('click', function () {
                setDrawColor(parseInt(this.getAttribute('color-number'), 10));
            });
        });

        // ---------- Favoriten (5 dauerhaft gespeicherte Farben) ----------
        var FAVORITES_KEY = 'tueftelpark-led-favorites';
        var $favorites = document.getElementById('favorites');

        function loadFavorites() {
            var favs = [null, null, null, null, null];
            try {
                var raw = localStorage.getItem(FAVORITES_KEY);
                if (raw) {
                    var parsed = JSON.parse(raw);
                    if (Array.isArray(parsed)) {
                        for (var i = 0; i < 5; i++) {
                            favs[i] = (typeof parsed[i] === 'number') ? parsed[i] : null;
                        }
                    }
                }
            } catch (e) { /* ignore */ }
            return favs;
        }

        var favorites = loadFavorites();

        function saveFavorites() {
            try {
                localStorage.setItem(FAVORITES_KEY, JSON.stringify(favorites));
            } catch (e) { /* ignore */ }
        }

        function renderFavorites() {
            $favorites.innerHTML = '';
            favorites.forEach(function (color, idx) {
                var $slot = document.createElement('span');
                var filled = (color !== null);
                $slot.className = 'favorite-slot' + (filled ? ' filled color-' + color : '');
                $slot.title = filled
                    ? ('Farbe 0x' + ('00' + color.toString(16)).slice(-2) + ' auswählen (Rechtsklick: leeren)')
                    : 'Aktuelle Farbe hier speichern';

                $slot.addEventListener('click', function () {
                    if (favorites[idx] === null) {
                        favorites[idx] = global_now_color;
                        saveFavorites();
                        renderFavorites();
                    } else {
                        setDrawColor(favorites[idx]);
                    }
                });

                $slot.addEventListener('contextmenu', function (e) {
                    e.preventDefault();
                    favorites[idx] = null;
                    saveFavorites();
                    renderFavorites();
                });

                $favorites.appendChild($slot);
            });
        }

        renderFavorites();

        function setPageTheme(themeName) {
            body.classList.remove('plain-theme', 'circuit-theme');
            body.classList.add(themeName);
        }

        // ---------- Play ----------
        function stopPlayback() {
            if (!playInterval) return;
            document.getElementById('play-button-stop').style.display = 'none';
            document.getElementById('play-button-play').style.display = '';
            clearInterval(playInterval);
            playInterval = null;
        }

        document.getElementById('play-button').addEventListener('click', function () {
            var $playIcon = document.getElementById('play-button-play');
            var $stopIcon = document.getElementById('play-button-stop');

            if (playInterval) {
                stopPlayback();
            } else {
                $stopIcon.style.display = '';
                $playIcon.style.display = 'none';

                playInterval = setInterval(function () {
                    var $selectedFrame = $frames.querySelector('.frame.selected');
                    var $nextFrame = ($selectedFrame && $selectedFrame.nextElementSibling) || $frames.querySelector('.frame');

                    if ($nextFrame) {
                        $hexInput.value = $nextFrame.getAttribute('data-hex');
                    }
                    processToSave($nextFrame);
                    hexInputToLeds();
                }, parseInt(document.getElementById('play-delay-input').value, 10) || 500);
            }
        });

        // ---------- Ganzen Editor zurücksetzen ----------
        // Setzt alles auf den Stand eines frisch geöffneten Editors. "Meine Filme" und
        // Favoriten nur auf Wunsch, damit eine Gruppe ihre Filme nicht aus Versehen verliert.
        function resetEditor(alsoSaved) {
            stopPlayback();
            setPipetteActive(false);

            $frames.innerHTML = '';
            $hexInput.value = patternToHexInputValue('ff'.repeat(64));
            hexInputToLeds();
            $byteArraysCheckbox.checked = false;
            document.getElementById('play-delay-input').value = 500;
            setDrawColor(0);
            processToSave(null); // Code, Bilderzähler und URL leeren

            if (alsoSaved) {
                movies = [null, null, null, null, null, null];
                saveMovies();
                renderMovieSlots();
                favorites = [null, null, null, null, null];
                saveFavorites();
                renderFavorites();
            }

            try { localStorage.removeItem(AUTOSAVE_KEY); } catch (e) { /* ignore */ }
            if (window.history && history.replaceState) {
                history.replaceState(null, '', window.location.pathname + window.location.search);
            }

            var $autosaveToast = document.getElementById('autosave-toast');
            if ($autosaveToast) $autosaveToast.remove();
            showImportToast(alsoSaved
                ? '✓ Editor zurückgesetzt – auch Filme und Favoriten gelöscht'
                : '✓ Editor zurückgesetzt', false);
        }

        var $resetDialog = document.getElementById('reset-dialog');
        var $resetSavedCheckbox = document.getElementById('reset-saved-checkbox');

        document.getElementById('reset-editor-button').addEventListener('click', function () {
            $resetSavedCheckbox.checked = false;
            if ($resetDialog && typeof $resetDialog.showModal === 'function') {
                $resetDialog.showModal();
                document.getElementById('reset-cancel-button').focus();
            } else if (window.confirm('Ganzen Editor zurücksetzen? Alle Bilder und der Code werden gelöscht.')) {
                resetEditor(false);
            }
        });

        // Bewusst ohne <form method="dialog">: das Absenden wurde nach einem Klick
        // auf eine Vorlage (Hash-Navigation) teils verschluckt. Esc schliesst ohne Reset.
        document.getElementById('reset-cancel-button').addEventListener('click', function () {
            $resetDialog.close();
        });

        document.getElementById('reset-confirm-button').addEventListener('click', function () {
            var alsoSaved = $resetSavedCheckbox.checked;
            $resetDialog.close();
            resetEditor(alsoSaved);
        });

        window.addEventListener('hashchange', function () {
            if (window.location.hash.slice(1) !== savedHashState) {
                loadState();
            }
        });

        // ---------- Bibliotheks-Links (Sets) ----------
        document.querySelectorAll('#sets a').forEach(function (a) {
            a.addEventListener('click', function () {
                // Hash wird nativ vom Browser gesetzt -> hashchange-Handler übernimmt das Laden
            });
        });

        function hasAutosaveContent(data) {
            if (!data) return false;
            if (data.patterns && data.patterns.length) return true;
            if (data.canvas && /[^f]/i.test(data.canvas)) return true;
            return false;
        }

        function restoreAutosave(data) {
            var patterns = (data.patterns || []).map(converter.fixPattern);
            $frames.innerHTML = '';
            for (var i = 0; i < patterns.length; i++) {
                $frames.appendChild(makeFrameElement(patterns[i]));
            }
            updateFrameCount(patterns.length);
            var canvas = (data.canvas && data.canvas.length === 128) ? data.canvas : 'ff'.repeat(64);
            $hexInput.value = patternToHexInputValue(canvas);
            printArduinoCode(patterns);
            hexInputToLeds();
            savedHashState = patterns.join('|');
            window.location.hash = savedHashState;
        }

        function showAutosaveNotice() {
            var $toast = document.createElement('div');
            $toast.id = 'autosave-toast';
            $toast.innerHTML = '✓ Letzter Stand automatisch geladen <button id="discard-autosave-button" type="button">Neu beginnen</button>';
            document.body.appendChild($toast);
            document.getElementById('discard-autosave-button').addEventListener('click', function () {
                try { localStorage.removeItem(AUTOSAVE_KEY); } catch (e) { /* ignore */ }
                window.location.hash = '';
                window.location.reload();
            });
            setTimeout(function () {
                $toast.classList.add('fade-out');
                setTimeout(function () { $toast.remove(); }, 600);
            }, 6000);
        }

        // ---------- Init ----------
        var initialHash = window.location.hash.slice(1);
        var autosaveRestored = false;
        if (!initialHash) {
            try {
                var rawAutosave = localStorage.getItem(AUTOSAVE_KEY);
                if (rawAutosave) {
                    var autosaveData = JSON.parse(rawAutosave);
                    if (hasAutosaveContent(autosaveData)) {
                        restoreAutosave(autosaveData);
                        autosaveRestored = true;
                        showAutosaveNotice();
                    }
                }
            } catch (e) { /* ignore */ }
        }
        if (!autosaveRestored) {
            loadState();
        }
        renderMovieSlots();

        setPageTheme('plain-theme');
        ledsToHex();

        // ---------- Warnung vor versehentlichem Schliessen ----------
        window.addEventListener('beforeunload', function (e) {
            var hasFrames = framesToPatterns().length > 0;
            var canvasHasContent = /[^f]/i.test(converter.fixPattern($hexInput.value));
            if (hasFrames || canvasHasContent) {
                e.preventDefault();
                e.returnValue = '';
            }
        });
    });
})();
