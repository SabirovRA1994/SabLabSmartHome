// =============================================================================
// Тестовое устройство для прослушивания мелодий зуммера в веб-интерфейсе WB.
// Устройство в WB: «Тест зуммера (мелодии)» (BuzzerTest).
// После выбора нужных мелодий это правило можно удалить или отключить.
// =============================================================================

var scriptStartTime = new Date();
var buzzer = require("sablab-buzzer");

function isReady() {
  return (new Date() - scriptStartTime) > 5000;
}

var BUTTONS = [
  { key: "arm", title: "1. Охрана (вверх)" },
  { key: "disarm", title: "2. Снятие охраны (вниз)" },
  { key: "tick", title: "3. Отсчёт + финал" },
  { key: "ding_dong", title: "4. Дверной звонок (Ding-Dong)" },
  { key: "error", title: "5. Ошибка / отказ" },
  { key: "alarm", title: "6. Тревога / сирена" },
  { key: "coin", title: "7. Mario — Монетка" },
  { key: "one_up", title: "8. Mario — 1-Up" },
  { key: "zelda", title: "9. Zelda — Секрет" },
  { key: "jingle_bells", title: "10. Jingle Bells (Новый год)" },
  { key: "imperial", title: "11. Star Wars — Имперский марш" },
  { key: "nokia", title: "12. Nokia Tune (короткий)" },
  { key: "tetris", title: "13. Tetris (Коробейники)" },
  { key: "mission_impossible", title: "14. Mission: Impossible" },
  { key: "pacman", title: "15. Pac-Man (старт)" },
  { key: "mario_theme", title: "16. Super Mario (главная тема)" },
  { key: "harry_potter", title: "17. Гарри Поттер" },
  { key: "pirates", title: "18. Пираты Карибского моря" },
  { key: "pink_panther", title: "19. Розовая пантера" },
  { key: "victory", title: "20. Победная фанфара (FF)" }
];

var cells = {
  volume: {
    title: "Громкость зуммера (%)",
    type: "range",
    min: 1,
    max: 100,
    value: 15,
    order: 1
  },
  stop: {
    title: "Стоп (выкл звук)",
    type: "pushbutton",
    order: 2
  }
};

BUTTONS.forEach(function (btn, idx) {
  cells[btn.key] = {
    title: btn.title,
    type: "pushbutton",
    order: idx + 3
  };
});

defineVirtualDevice("BuzzerTest", {
  title: "Тест зуммера (мелодии)",
  cells: cells
});

BUTTONS.forEach(function (btn) {
  defineRule("BuzzerTest_play_" + btn.key, {
    whenChanged: "BuzzerTest/" + btn.key,
    then: function () {
      if (!isReady()) return;
      buzzer.play(btn.key, dev["BuzzerTest/volume"]);
    }
  });
});

defineRule("BuzzerTest_stop", {
  whenChanged: "BuzzerTest/stop",
  then: function () {
    if (!isReady()) return;
    buzzer.stop();
  }
});
