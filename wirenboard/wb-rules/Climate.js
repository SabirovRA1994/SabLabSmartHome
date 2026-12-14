// =============================================================================
// Вытяжка в ванной по проводной кнопке (wb-mcm8_82/Input 1).
//
// 1 клик (Single Press):
//   - Если вытяжка (wb-mwac-v2_33/Output K2) выключена — включает на 5 минут.
//   - Если уже включена — выключает сразу и сбрасывает таймер.
// =============================================================================

var scriptStartTime = new Date();
var HOOD_TIMER_MS = 5 * 60 * 1000; // 5 минут
var HOOD_CONTROL = "wb-mwac-v2_33/Output K2";
var hoodTimerId = null;

function isReady() {
  return (new Date() - scriptStartTime) > 5000;
}

function clearHoodTimer() {
  if (hoodTimerId) {
    try {
      clearTimeout(hoodTimerId);
    } catch (e) {}
    hoodTimerId = null;
  }
}

function toggleHood() {
  if (dev[HOOD_CONTROL]) {
    dev[HOOD_CONTROL] = false;
    clearHoodTimer();
    log.info("Climate: вытяжка ванной выключена вручную");
  } else {
    dev[HOOD_CONTROL] = true;
    clearHoodTimer();
    log.info("Climate: вытяжка ванной включена на 5 минут");
    hoodTimerId = setTimeout(function () {
      dev[HOOD_CONTROL] = false;
      hoodTimerId = null;
      log.info("Climate: вытяжка ванной выключена по таймеру");
    }, HOOD_TIMER_MS);
  }
}

defineRule("Air_Range_Hood_BathRoom", {
  whenChanged: "wb-mcm8_82/Input 1 Single Press Counter",
  then: function () {
    if (!isReady()) return;
    toggleHood();
  }
});
