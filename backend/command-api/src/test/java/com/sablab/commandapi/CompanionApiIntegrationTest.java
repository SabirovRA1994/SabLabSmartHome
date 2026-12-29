package com.sablab.commandapi;

import static org.hamcrest.Matchers.containsString;
import static org.hamcrest.Matchers.hasSize;
import static org.hamcrest.Matchers.is;
import static org.mockito.ArgumentMatchers.anyBoolean;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.atLeastOnce;
import static org.mockito.Mockito.clearInvocations;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.servlet.http.Cookie;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.MediaType;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;

@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles("test")
class CompanionApiIntegrationTest {

  private static final String BOT_TOKEN = "super-secret-companion-token-12345";

  @Autowired private MockMvc mvc;
  @Autowired private ObjectMapper mapper;
  @Autowired private VacuumScheduleService vacuumSchedules;
  @Autowired private CycleTrackerService cycleTracker;
  @MockitoBean private MqttCommandPublisher mqtt;

  @Test
  void companionTokenIsStrictlyScopedAwayFromRelaysAndSensors() throws Exception {
    mvc.perform(get("/api/v1/shopping/active"))
        .andExpect(status().isUnauthorized());

    mvc.perform(get("/api/v1/shopping/active").header("X-Companion-Token", "wrong-token"))
        .andExpect(status().isUnauthorized());

    mvc.perform(get("/api/v1/shopping/active").header("X-Companion-Token", BOT_TOKEN))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.list.status", is("active")));

    // Bot token MUST NEVER access water-valve, leakage-reset, v-out, non-whitelisted relays, sensors, or snapshot
    mvc.perform(post("/api/v1/relays/water-valve/on").header("X-Companion-Token", BOT_TOKEN))
        .andExpect(status().isUnauthorized());

    mvc.perform(post("/api/v1/relays/leakage-reset/on").header("X-Companion-Token", BOT_TOKEN))
        .andExpect(status().isUnauthorized());

    mvc.perform(post("/api/v1/relays/v-out/on").header("X-Companion-Token", BOT_TOKEN))
        .andExpect(status().isUnauthorized());

    mvc.perform(post("/api/v1/relays/floor-bath/on").header("X-Companion-Token", BOT_TOKEN))
        .andExpect(status().isUnauthorized());

    mvc.perform(get("/api/v1/snapshot").header("X-Companion-Token", BOT_TOKEN))
        .andExpect(status().isUnauthorized());

    mvc.perform(get("/api/v1/sensors").header("X-Companion-Token", BOT_TOKEN))
        .andExpect(status().isUnauthorized());

    // Whitelisted lights, New Year, breezer relay & writable sensor ARE allowed for companion-bot
    mvc.perform(post("/api/v1/relays/kitchen/on").header("X-Companion-Token", BOT_TOKEN))
        .andExpect(status().isAccepted());

    mvc.perform(post("/api/v1/relays/new-year/on").header("X-Companion-Token", BOT_TOKEN))
        .andExpect(status().isAccepted());

    mvc.perform(post("/api/v1/relays/asp100-bed/on").header("X-Companion-Token", BOT_TOKEN))
        .andExpect(status().isAccepted());

    mvc.perform(
            post("/api/v1/sensors/asp100-bed-speed")
                .header("X-Companion-Token", BOT_TOKEN)
                .contentType(MediaType.APPLICATION_JSON)
                .content("""
                    {"value": "3"}
                    """))
        .andExpect(status().isAccepted());
  }

  @Test
  void shoppingCategoriesAreIndependentAndMovable() throws Exception {
    MvcResult res =
        mvc.perform(
                post("/api/v1/shopping/items")
                    .header("X-Companion-Token", BOT_TOKEN)
                    .contentType(MediaType.APPLICATION_JSON)
                    .content(
                        """
                        {
                          "telegramUserId": 100000001,
                          "items": [
                            {"title": "Куртка зимняя", "category": "clothes"},
                            {"title": "Выбрать регистратор", "category": "attention"}
                          ]
                        }
                        """))
            .andExpect(status().isCreated())
            .andExpect(jsonPath("$.overview.clothes.items[0].title", is("Куртка зимняя")))
            .andExpect(jsonPath("$.overview.attention.items[0].title", is("Выбрать регистратор")))
            .andReturn();

    JsonNode body = mapper.readTree(res.getResponse().getContentAsString());
    long jacketId = body.get("created").get(0).get("id").asLong();
    long dashcamId = body.get("created").get(1).get("id").asLong();

    // Move jacket to attention
    mvc.perform(
            post("/api/v1/shopping/items/" + jacketId + "/move")
                .header("X-Companion-Token", BOT_TOKEN)
                .contentType(MediaType.APPLICATION_JSON)
                .content("""
                    {"category": "attention"}
                    """))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.category", is("attention")));

    // Clean up test items
    mvc.perform(delete("/api/v1/shopping/items/" + jacketId).header("X-Companion-Token", BOT_TOKEN))
        .andExpect(status().isNoContent());
    mvc.perform(delete("/api/v1/shopping/items/" + dashcamId).header("X-Companion-Token", BOT_TOKEN))
        .andExpect(status().isNoContent());
  }

  @Test
  void shoppingLifecycleAddToggleCloseWithCarryOver() throws Exception {
    MvcResult added =
        mvc.perform(
                post("/api/v1/shopping/items")
                    .header("X-Companion-Token", BOT_TOKEN)
                    .contentType(MediaType.APPLICATION_JSON)
                    .content(
                        """
                        {
                          "items": [
                            {"title": "Молоко", "quantity": "2 л", "addedBy": "Алексей"},
                            {"title": "Хлеб", "quantity": "1 шт", "addedBy": "Алексей"}
                          ]
                        }
                        """))
            .andExpect(status().isCreated())
            .andExpect(jsonPath("$.created", hasSize(2)))
            .andReturn();

    JsonNode createdJson = mapper.readTree(added.getResponse().getContentAsString());
    long milkId = createdJson.get("created").get(0).get("id").asLong();

    // Edit milk title and quantity
    mvc.perform(
            patch("/api/v1/shopping/items/" + milkId)
                .header("X-Companion-Token", BOT_TOKEN)
                .contentType(MediaType.APPLICATION_JSON)
                .content("""
                    {"title": "Молоко 3.2%", "quantity": "1 л"}
                    """))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.title", is("Молоко 3.2%")))
        .andExpect(jsonPath("$.quantity", is("1 л")));

    // Mark milk bought
    mvc.perform(
            post("/api/v1/shopping/items/" + milkId + "/toggle")
                .header("X-Companion-Token", BOT_TOKEN))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.bought", is(true)));

    // Close active list and carry over unbought (Bread)
    mvc.perform(
            post("/api/v1/shopping/lists/close")
                .header("X-Companion-Token", BOT_TOKEN)
                .contentType(MediaType.APPLICATION_JSON)
                .content(
                    """
                    {"carryOverUnbought": true, "nextTitle": "Новый список Лента"}
                    """))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.closedList.status", is("closed")))
        .andExpect(jsonPath("$.activeList.status", is("active")))
        .andExpect(jsonPath("$.activeList.title", is("Новый список Лента")))
        .andExpect(jsonPath("$.carriedCount", is(1)))
        .andExpect(jsonPath("$.items[0].title", is("Хлеб")));

    // Check headers list includes both active and closed
    mvc.perform(get("/api/v1/shopping/lists").header("X-Companion-Token", BOT_TOKEN))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$[0].status", is("active")));
  }

  @Test
  void trashReminderUpdatesDbAndPublishesMqtt() throws Exception {
    mvc.perform(
            post("/api/v1/trash")
                .header("X-Companion-Token", BOT_TOKEN)
                .contentType(MediaType.APPLICATION_JSON)
                .content("""
                    {"needed": true, "note": "Полный пакет на кухне", "actor": "Алексей"}
                    """))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.needed", is(true)))
        .andExpect(jsonPath("$.note", is("Полный пакет на кухне")))
        .andExpect(jsonPath("$.updatedBy", is("Алексей")));

    verify(mqtt, atLeastOnce()).publishBestEffort(anyString(), anyString(), anyBoolean());

    mvc.perform(
            post("/api/v1/trash")
                .header("X-Companion-Token", BOT_TOKEN)
                .contentType(MediaType.APPLICATION_JSON)
                .content("""
                    {"needed": false, "actor": "Алексей"}
                    """))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.needed", is(false)));
  }

  @Test
  void usersTableResolvesSeededFamilyMembers() throws Exception {
    mvc.perform(get("/api/v1/users").header("X-Companion-Token", BOT_TOKEN))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$", hasSize(2)))
        .andExpect(jsonPath("$[0].displayName", is("Алексей")))
        .andExpect(jsonPath("$[1].displayName", is("Мария")));

    MvcResult created =
        mvc.perform(
                post("/api/v1/shopping/items")
                    .header("X-Companion-Token", BOT_TOKEN)
                    .contentType(MediaType.APPLICATION_JSON)
                    .content(
                        """
                        {
                          "telegramUserId": 100000001,
                          "items": [{"title": "Сыр", "quantity": "300 г"}]
                        }
                        """))
            .andExpect(status().isCreated())
            .andExpect(jsonPath("$.created[0].addedBy", is("Алексей")))
            .andExpect(jsonPath("$.created[0].addedByUserId", is(1)))
            .andReturn();

    long cheeseId = mapper.readTree(created.getResponse().getContentAsString()).get("created").get(0).get("id").asLong();
    mvc.perform(delete("/api/v1/shopping/items/" + cheeseId).header("X-Companion-Token", BOT_TOKEN))
        .andExpect(status().isNoContent());
  }

  @Test
  void notesInboxCreatesAndExportsMarkdown() throws Exception {
    MvcResult res =
        mvc.perform(
                post("/api/v1/notes")
                    .header("X-Companion-Token", BOT_TOKEN)
                    .contentType(MediaType.APPLICATION_JSON)
                    .content(
                        """
                        {
                          "rawText": "Поставить геркон на входную дверь и связать с Алисой #smarthome #door",
                          "sourceType": "text",
                          "author": "Алексей"
                        }
                        """))
            .andExpect(status().isCreated())
            .andExpect(jsonPath("$.tags", containsString("smarthome")))
            .andExpect(jsonPath("$.tags", containsString("door")))
            .andExpect(jsonPath("$.status", is("inbox")))
            .andReturn();

    long noteId = mapper.readTree(res.getResponse().getContentAsString()).get("id").asLong();

    mvc.perform(get("/api/v1/notes/" + noteId + "/markdown").header("X-Companion-Token", BOT_TOKEN))
        .andExpect(status().isOk())
        .andExpect(content().string(containsString("tags: [smarthome, door]")))
        .andExpect(content().string(containsString("Поставить геркон на входную дверь")));

    // Edit note title and text
    mvc.perform(
            patch("/api/v1/notes/" + noteId)
                .header("X-Companion-Token", BOT_TOKEN)
                .contentType(MediaType.APPLICATION_JSON)
                .content(
                    """
                    {
                      "title": "Геркон двери",
                      "rawText": "Поставить геркон и проверить задержку #door #security"
                    }
                    """))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.title", is("Геркон двери")))
        .andExpect(jsonPath("$.tags", containsString("security")));

    mvc.perform(delete("/api/v1/notes/" + noteId).header("X-Companion-Token", BOT_TOKEN))
        .andExpect(status().isNoContent());
  }

  @Test
  void tasksLifecycleWorksWithAuthorResolution() throws Exception {
    MvcResult res =
        mvc.perform(
                post("/api/v1/tasks")
                    .header("X-Companion-Token", BOT_TOKEN)
                    .contentType(MediaType.APPLICATION_JSON)
                    .content(
                        """
                        {
                          "title": "Найти кейс для iPad",
                          "telegramUserId": 100000001
                        }
                        """))
            .andExpect(status().isCreated())
            .andExpect(jsonPath("$.title", is("Найти кейс для iPad")))
            .andExpect(jsonPath("$.done", is(false)))
            .andExpect(jsonPath("$.createdBy", is("Алексей")))
            .andExpect(jsonPath("$.createdByUserId", is(1)))
            .andReturn();

    long taskId = mapper.readTree(res.getResponse().getContentAsString()).get("id").asLong();

    // Edit task title and dueDate via PATCH
    mvc.perform(
            patch("/api/v1/tasks/" + taskId)
                .header("X-Companion-Token", BOT_TOKEN)
                .contentType(MediaType.APPLICATION_JSON)
                .content("""
                    {"title": "Купить чехол для планшета", "dueDate": "2026-12-21", "updateDueDate": true}
                    """))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.title", is("Купить чехол для планшета")))
        .andExpect(jsonPath("$.dueDate", is("2026-12-21")));

    // Update dueDate to move task into calendar, then clear it
    mvc.perform(
            post("/api/v1/tasks/" + taskId + "/due-date")
                .header("X-Companion-Token", BOT_TOKEN)
                .contentType(MediaType.APPLICATION_JSON)
                .content("""
                    {"dueDate": "2026-12-20"}
                    """))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.dueDate", is("2026-12-20")));

    mvc.perform(
            post("/api/v1/tasks/" + taskId + "/due-date")
                .header("X-Companion-Token", BOT_TOKEN)
                .contentType(MediaType.APPLICATION_JSON)
                .content("""
                    {"dueDate": null}
                    """))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.dueDate").value(org.hamcrest.Matchers.nullValue()));

    // Create task directly with dueDate
    MvcResult datedRes =
        mvc.perform(
                post("/api/v1/tasks")
                    .header("X-Companion-Token", BOT_TOKEN)
                    .contentType(MediaType.APPLICATION_JSON)
                    .content(
                        """
                        {
                          "title": "Поменять фильтры",
                          "telegramUserId": 100000001,
                          "dueDate": "2026-12-25"
                        }
                        """))
            .andExpect(status().isCreated())
            .andExpect(jsonPath("$.dueDate", is("2026-12-25")))
            .andReturn();
    long datedTaskId =
        mapper.readTree(datedRes.getResponse().getContentAsString()).get("id").asLong();

    // Invalid dueDate returns 400
    mvc.perform(
            post("/api/v1/tasks")
                .header("X-Companion-Token", BOT_TOKEN)
                .contentType(MediaType.APPLICATION_JSON)
                .content("""
                    {"title": "Плохая дата", "dueDate": "25-12-2026"}
                    """))
        .andExpect(status().isBadRequest());

    mvc.perform(delete("/api/v1/tasks/" + datedTaskId).header("X-Companion-Token", BOT_TOKEN))
        .andExpect(status().isNoContent());

    mvc.perform(post("/api/v1/tasks/" + taskId + "/toggle").header("X-Companion-Token", BOT_TOKEN))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.done", is(true)));

    mvc.perform(post("/api/v1/tasks/clear-done").header("X-Companion-Token", BOT_TOKEN))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.deleted", is(1)));
  }

  @Test
  void taskTopicsCrudAndTaskAssignmentWork() throws Exception {
    // Seeded default topics exist
    mvc.perform(get("/api/v1/tasks/topics").header("X-Companion-Token", BOT_TOKEN))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$[0].name", is("Личные")))
        .andExpect(jsonPath("$[1].name", is("Ремонт")));

    // Create custom topic
    MvcResult topicRes =
        mvc.perform(
                post("/api/v1/tasks/topics")
                    .header("X-Companion-Token", BOT_TOKEN)
                    .contentType(MediaType.APPLICATION_JSON)
                    .content("""
                        {"name": "Авто"}
                        """))
            .andExpect(status().isCreated())
            .andExpect(jsonPath("$.name", is("Авто")))
            .andReturn();
    long topicId = mapper.readTree(topicRes.getResponse().getContentAsString()).get("id").asLong();

    // Duplicate topic name rejected (case-insensitive)
    mvc.perform(
            post("/api/v1/tasks/topics")
                .header("X-Companion-Token", BOT_TOKEN)
                .contentType(MediaType.APPLICATION_JSON)
                .content("""
                    {"name": "авто"}
                    """))
        .andExpect(status().isBadRequest());

    // Rename topic
    mvc.perform(
            patch("/api/v1/tasks/topics/" + topicId)
                .header("X-Companion-Token", BOT_TOKEN)
                .contentType(MediaType.APPLICATION_JSON)
                .content("""
                    {"name": "Машина"}
                    """))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.name", is("Машина")));

    // Create task in that topic
    MvcResult taskRes =
        mvc.perform(
                post("/api/v1/tasks")
                    .header("X-Companion-Token", BOT_TOKEN)
                    .contentType(MediaType.APPLICATION_JSON)
                    .content(
                        """
                        {
                          "title": "Поменять резину",
                          "topicId": %d
                        }
                        """
                            .formatted(topicId)))
            .andExpect(status().isCreated())
            .andExpect(jsonPath("$.topicId", is((int) topicId)))
            .andExpect(jsonPath("$.topicName", is("Машина")))
            .andReturn();
    long taskId = mapper.readTree(taskRes.getResponse().getContentAsString()).get("id").asLong();

    // Delete topic -> task stays intact with null topicId (ON DELETE SET NULL)
    mvc.perform(delete("/api/v1/tasks/topics/" + topicId).header("X-Companion-Token", BOT_TOKEN))
        .andExpect(status().isNoContent());

    mvc.perform(get("/api/v1/tasks").header("X-Companion-Token", BOT_TOKEN))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$[?(@.id == " + taskId + ")].title").value(org.hamcrest.Matchers.hasItem("Поменять резину")));

    mvc.perform(delete("/api/v1/tasks/" + taskId).header("X-Companion-Token", BOT_TOKEN))
        .andExpect(status().isNoContent());
  }

  @Test
  void guestAccountIsStrictlyReadOnlyAndIsolatedFromPrivateData() throws Exception {
    MvcResult loginRes =
        mvc.perform(
                post("/api/v1/auth/login")
                    .contentType(MediaType.APPLICATION_JSON)
                    .content("""
                        {"login": "guest", "password": "guestpass123"}
                        """))
            .andExpect(status().isOk())
            .andExpect(jsonPath("$.login", is("guest")))
            .andExpect(jsonPath("$.role", is("guest")))
            .andReturn();

    Cookie session = loginRes.getResponse().getCookie("sablab_session");
    org.junit.jupiter.api.Assertions.assertNotNull(session);

    // Allowed: /auth/me and read-only telemetry snapshot
    mvc.perform(get("/api/v1/auth/me").cookie(session))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.role", is("guest")));

    mvc.perform(get("/api/v1/snapshot").cookie(session))
        .andExpect(status().isOk());

    // Forbidden: any relay or sensor write, voice control
    mvc.perform(post("/api/v1/relays/kitchen/on").cookie(session))
        .andExpect(status().isForbidden())
        .andExpect(jsonPath("$.error", is("guest_read_only")));

    mvc.perform(post("/api/v1/relays/water-valve/on").cookie(session))
        .andExpect(status().isForbidden())
        .andExpect(jsonPath("$.error", is("guest_read_only")));

    mvc.perform(post("/api/v1/relays/asp100-bed/on").cookie(session))
        .andExpect(status().isForbidden())
        .andExpect(jsonPath("$.error", is("guest_read_only")));

    mvc.perform(
            post("/api/v1/sensors/asp100-bed-speed")
                .cookie(session)
                .contentType(MediaType.APPLICATION_JSON)
                .content("""
                    {"value": "4"}
                    """))
        .andExpect(status().isForbidden())
        .andExpect(jsonPath("$.error", is("guest_read_only")));

    mvc.perform(
            post("/api/v1/sensors/home-mode")
                .cookie(session)
                .contentType(MediaType.APPLICATION_JSON)
                .content("""
                    {"value": "away"}
                    """))
        .andExpect(status().isForbidden())
        .andExpect(jsonPath("$.error", is("guest_read_only")));

    mvc.perform(post("/api/v1/voice").cookie(session))
        .andExpect(status().isForbidden())
        .andExpect(jsonPath("$.error", is("guest_read_only")));

    // Forbidden: private household DB sections (both read and write)
    mvc.perform(get("/api/v1/shopping/overview").cookie(session))
        .andExpect(status().isForbidden())
        .andExpect(jsonPath("$.error", is("guest_read_only")));

    mvc.perform(get("/api/v1/tasks").cookie(session))
        .andExpect(status().isForbidden())
        .andExpect(jsonPath("$.error", is("guest_read_only")));

    mvc.perform(get("/api/v1/notes").cookie(session))
        .andExpect(status().isForbidden())
        .andExpect(jsonPath("$.error", is("guest_read_only")));

    mvc.perform(get("/api/v1/trash").cookie(session))
        .andExpect(status().isForbidden())
        .andExpect(jsonPath("$.error", is("guest_read_only")));

    mvc.perform(get("/api/v1/users").cookie(session))
        .andExpect(status().isForbidden())
        .andExpect(jsonPath("$.error", is("guest_read_only")));

    verify(mqtt, never()).publish(anyString(), anyString());

    // Allowed: logout invalidates session
    mvc.perform(post("/api/v1/auth/logout").cookie(session))
        .andExpect(status().isOk());

    mvc.perform(get("/api/v1/auth/me").cookie(session))
        .andExpect(status().isUnauthorized());
  }

  @Test
  void loginRateLimitNormalizesLoginCaseAndWhitespace() throws Exception {
    String[] variants = {"bruteuser", "BruteUser", " BRUTEUSER ", "bRuTeUsEr", "bruteuser "};
    for (String variant : variants) {
      mvc.perform(
              post("/api/v1/auth/login")
                  .header("X-Real-IP", "10.20.30.40")
                  .contentType(MediaType.APPLICATION_JSON)
                  .content("{\"login\":\"" + variant + "\",\"password\":\"wrong\"}"))
          .andExpect(status().isUnauthorized());
    }
    mvc.perform(
            post("/api/v1/auth/login")
                .header("X-Real-IP", "10.20.30.40")
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"login\":\"BRUTEUSER\",\"password\":\"wrong\"}"))
        .andExpect(status().isTooManyRequests());
  }

  @Test
  void vacuumSchedulesCrudAndSafetyCheckedExecution() throws Exception {
    java.time.ZoneId msk = java.time.ZoneId.of("Europe/Moscow");
    // Monday 2026-12-28 10:55 MSK
    vacuumSchedules.setClockForTest(
        java.time.Clock.fixed(
            java.time.ZonedDateTime.of(2026, 12, 28, 10, 55, 0, 0, msk).toInstant(), msk));
    try {
      // 1) Create recurring schedule (Mon, Wed, Fri at 11:00)
      MvcResult recRes =
          mvc.perform(
                  post("/api/v1/vacuum/schedules")
                      .header("X-Companion-Token", BOT_TOKEN)
                      .contentType(MediaType.APPLICATION_JSON)
                      .content(
                          """
                          {
                            "kind": "recurring",
                            "timeOfDay": "11:00",
                            "days": [1, 3, 5],
                            "label": "Будни"
                          }
                          """))
              .andExpect(status().isCreated())
              .andExpect(jsonPath("$.kind", is("recurring")))
              .andExpect(jsonPath("$.timeOfDay", is("11:00")))
              .andExpect(jsonPath("$.days", hasSize(3)))
              .andExpect(jsonPath("$.enabled", is(true)))
              .andReturn();
      long recId = mapper.readTree(recRes.getResponse().getContentAsString()).get("id").asLong();

      // 2) Create one-shot timer via delayMinutes=5 -> 2026-12-28 11:00
      MvcResult onceRes =
          mvc.perform(
                  post("/api/v1/vacuum/schedules")
                      .header("X-Companion-Token", BOT_TOKEN)
                      .contentType(MediaType.APPLICATION_JSON)
                      .content(
                          """
                          {
                            "delayMinutes": 5,
                            "label": "Через 5 мин"
                          }
                          """))
              .andExpect(status().isCreated())
              .andExpect(jsonPath("$.kind", is("once")))
              .andExpect(jsonPath("$.timeOfDay", is("11:00")))
              .andExpect(jsonPath("$.runDate", is("2026-12-28")))
              .andExpect(jsonPath("$.enabled", is(true)))
              .andReturn();
      long onceId = mapper.readTree(onceRes.getResponse().getContentAsString()).get("id").asLong();

      // 3) Advance clock to 11:00 MSK, vacuum docked & battery 88% -> both fire once
      vacuumSchedules.setClockForTest(
          java.time.Clock.fixed(
              java.time.ZonedDateTime.of(2026, 12, 28, 11, 0, 10, 0, msk).toInstant(), msk));
      when(mqtt.cached("/devices/RoborockS5Max/controls/state")).thenReturn("docked");
      when(mqtt.cached("/devices/RoborockS5Max/controls/battery")).thenReturn("88");
      clearInvocations(mqtt);

      vacuumSchedules.evaluateDueSchedules();
      verify(mqtt, times(2)).publish("/devices/RoborockS5Max/controls/command/on", "start");

      // Second tick in the same minute must NOT double-fire
      vacuumSchedules.evaluateDueSchedules();
      verify(mqtt, times(2)).publish("/devices/RoborockS5Max/controls/command/on", "start");

      // Verify recurring stayed enabled, one-shot auto-disabled
      mvc.perform(get("/api/v1/vacuum/schedules").header("X-Companion-Token", BOT_TOKEN))
          .andExpect(status().isOk())
          .andExpect(jsonPath("$[?(@.id==" + recId + ")].enabled").value(org.hamcrest.Matchers.contains(true)))
          .andExpect(jsonPath("$[?(@.id==" + recId + ")].lastRunStatus").value(org.hamcrest.Matchers.contains("started")))
          .andExpect(jsonPath("$[?(@.id==" + onceId + ")].enabled").value(org.hamcrest.Matchers.contains(false)))
          .andExpect(jsonPath("$[?(@.id==" + onceId + ")].lastRunStatus").value(org.hamcrest.Matchers.contains("started")));

      // 4) Low battery check: Wednesday 2026-12-30 11:00 MSK, battery=15% -> skip without MQTT publish
      vacuumSchedules.setClockForTest(
          java.time.Clock.fixed(
              java.time.ZonedDateTime.of(2026, 12, 30, 11, 0, 5, 0, msk).toInstant(), msk));
      when(mqtt.cached("/devices/RoborockS5Max/controls/state")).thenReturn("docked");
      when(mqtt.cached("/devices/RoborockS5Max/controls/battery")).thenReturn("15");
      clearInvocations(mqtt);

      vacuumSchedules.evaluateDueSchedules();
      verify(mqtt, never()).publish("/devices/RoborockS5Max/controls/command/on", "start");
      mvc.perform(get("/api/v1/vacuum/schedules").header("X-Companion-Token", BOT_TOKEN))
          .andExpect(status().isOk())
          .andExpect(
              jsonPath("$[?(@.id==" + recId + ")].lastRunStatus")
                  .value(org.hamcrest.Matchers.contains("skipped_low_battery")));

      // 5) Not docked check: Friday 2027-01-01 11:00 MSK, state=cleaning -> skip without MQTT publish
      vacuumSchedules.setClockForTest(
          java.time.Clock.fixed(
              java.time.ZonedDateTime.of(2027, 1, 1, 11, 0, 5, 0, msk).toInstant(), msk));
      when(mqtt.cached("/devices/RoborockS5Max/controls/state")).thenReturn("cleaning");
      when(mqtt.cached("/devices/RoborockS5Max/controls/battery")).thenReturn("95");
      clearInvocations(mqtt);

      vacuumSchedules.evaluateDueSchedules();
      verify(mqtt, never()).publish("/devices/RoborockS5Max/controls/command/on", "start");
      mvc.perform(get("/api/v1/vacuum/schedules").header("X-Companion-Token", BOT_TOKEN))
          .andExpect(status().isOk())
          .andExpect(
              jsonPath("$[?(@.id==" + recId + ")].lastRunStatus")
                  .value(org.hamcrest.Matchers.contains("skipped_not_docked")));

      // 6) Clean up test schedules
      mvc.perform(delete("/api/v1/vacuum/schedules/" + recId).header("X-Companion-Token", BOT_TOKEN))
          .andExpect(status().isNoContent());
      mvc.perform(delete("/api/v1/vacuum/schedules/" + onceId).header("X-Companion-Token", BOT_TOKEN))
          .andExpect(status().isNoContent());
    } finally {
      vacuumSchedules.setClockForTest(null);
    }
  }

  @Test
  void uiSettingsHumidifierRoomCanBeReadAndUpdatedByOwner() throws Exception {
    MvcResult loginRes =
        mvc.perform(
                post("/api/v1/auth/login")
                    .contentType(MediaType.APPLICATION_JSON)
                    .content("""
                        {"login": "owner", "password": "testpassword123"}
                        """))
            .andExpect(status().isOk())
            .andReturn();
    Cookie ownerCookie = loginRes.getResponse().getCookie("sablab_session");
    org.junit.jupiter.api.Assertions.assertNotNull(ownerCookie);

    mvc.perform(get("/api/v1/settings/ui").cookie(ownerCookie))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.humidifier_room", is("bed")));

    mvc.perform(
            put("/api/v1/settings/ui/humidifier_room")
                .cookie(ownerCookie)
                .contentType(MediaType.APPLICATION_JSON)
                .content("""
                    {"value": "liv"}
                    """))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.humidifier_room", is("liv")));

    mvc.perform(
            put("/api/v1/settings/ui/humidifier_room")
                .cookie(ownerCookie)
                .contentType(MediaType.APPLICATION_JSON)
                .content("""
                    {"value": "invalid_room"}
                    """))
        .andExpect(status().isBadRequest());

    // Restore default
    mvc.perform(
            put("/api/v1/settings/ui/humidifier_room")
                .cookie(ownerCookie)
                .contentType(MediaType.APPLICATION_JSON)
                .content("""
                    {"value": "bed"}
                    """))
        .andExpect(status().isOk());
  }

  @Test
  void cycleTrackerCalculatesProportionalQuartersAndBlocksGuests() throws Exception {
    // Companion token is NOT allowed on private /api/v1/cycle
    mvc.perform(get("/api/v1/cycle").header("X-Companion-Token", BOT_TOKEN))
        .andExpect(status().isUnauthorized());

    MvcResult loginRes =
        mvc.perform(
                post("/api/v1/auth/login")
                    .contentType(MediaType.APPLICATION_JSON)
                    .content("""
                        {"login": "owner", "password": "testpassword123"}
                        """))
            .andExpect(status().isOk())
            .andReturn();
    Cookie ownerCookie = loginRes.getResponse().getCookie("sablab_session");
    org.junit.jupiter.api.Assertions.assertNotNull(ownerCookie);

    java.time.ZoneId msk = java.time.ZoneId.of("Europe/Moscow");
    try {
      cycleTracker.setClockForTest(
          java.time.Clock.fixed(
              java.time.ZonedDateTime.of(2026, 12, 1, 10, 0, 0, 0, msk).toInstant(), msk));

      // Initial empty state
      mvc.perform(get("/api/v1/cycle").cookie(ownerCookie))
          .andExpect(status().isOk())
          .andExpect(jsonPath("$.cycleLengthDays", is(28)))
          .andExpect(jsonPath("$.indicatorVisible", is(true)))
          .andExpect(jsonPath("$.color", is("none")));

      // Record start date 2026-12-01 (day 1 -> week 1 orange)
      MvcResult addRes =
          mvc.perform(
                  post("/api/v1/cycle/entries")
                      .cookie(ownerCookie)
                      .contentType(MediaType.APPLICATION_JSON)
                      .content("""
                          {"startDate": "2026-12-01"}
                          """))
              .andExpect(status().isOk())
              .andExpect(jsonPath("$.dayOfCycle", is(1)))
              .andExpect(jsonPath("$.weekNumber", is(1)))
              .andExpect(jsonPath("$.color", is("orange")))
              .andExpect(jsonPath("$.nextExpectedDate", is("2026-12-29")))
              .andReturn();
      long entryId =
          mapper.readTree(addRes.getResponse().getContentAsString())
              .get("entries")
              .get(0)
              .get("id")
              .asLong();

      // Day 8 -> week 2 green
      cycleTracker.setClockForTest(
          java.time.Clock.fixed(
              java.time.ZonedDateTime.of(2026, 12, 8, 10, 0, 0, 0, msk).toInstant(), msk));
      mvc.perform(get("/api/v1/cycle").cookie(ownerCookie))
          .andExpect(status().isOk())
          .andExpect(jsonPath("$.dayOfCycle", is(8)))
          .andExpect(jsonPath("$.weekNumber", is(2)))
          .andExpect(jsonPath("$.color", is("green")));

      // Day 15 -> week 3 blue
      cycleTracker.setClockForTest(
          java.time.Clock.fixed(
              java.time.ZonedDateTime.of(2026, 12, 15, 10, 0, 0, 0, msk).toInstant(), msk));
      mvc.perform(get("/api/v1/cycle").cookie(ownerCookie))
          .andExpect(status().isOk())
          .andExpect(jsonPath("$.dayOfCycle", is(15)))
          .andExpect(jsonPath("$.weekNumber", is(3)))
          .andExpect(jsonPath("$.color", is("blue")));

      // Day 22 -> week 4 red
      cycleTracker.setClockForTest(
          java.time.Clock.fixed(
              java.time.ZonedDateTime.of(2026, 12, 22, 10, 0, 0, 0, msk).toInstant(), msk));
      mvc.perform(get("/api/v1/cycle").cookie(ownerCookie))
          .andExpect(status().isOk())
          .andExpect(jsonPath("$.dayOfCycle", is(22)))
          .andExpect(jsonPath("$.weekNumber", is(4)))
          .andExpect(jsonPath("$.color", is("red")))
          .andExpect(jsonPath("$.overdueDays", is(0)));

      // Day 30 (2026-12-30) -> auto-rolls over on planned 2026-12-29 to day 2, week 1 orange!
      cycleTracker.setClockForTest(
          java.time.Clock.fixed(
              java.time.ZonedDateTime.of(2026, 12, 30, 10, 0, 0, 0, msk).toInstant(), msk));
      mvc.perform(get("/api/v1/cycle").cookie(ownerCookie))
          .andExpect(status().isOk())
          .andExpect(jsonPath("$.lastStartDate", is("2026-12-29")))
          .andExpect(jsonPath("$.autoRolled", is(true)))
          .andExpect(jsonPath("$.dayOfCycle", is(2)))
          .andExpect(jsonPath("$.weekNumber", is(1)))
          .andExpect(jsonPath("$.color", is("orange")))
          .andExpect(jsonPath("$.nextExpectedDate", is("2027-01-26")))
          .andExpect(jsonPath("$.upcomingDates[0]", is("2027-01-26")))
          .andExpect(jsonPath("$.upcomingDates[1]", is("2027-02-23")));

      // Editing the auto-rolled start date to actual 2026-12-27 confirms it & rebuilds upcoming plans
      MvcResult adjustedRes =
          mvc.perform(
                  put("/api/v1/cycle/current-start")
                      .cookie(ownerCookie)
                      .contentType(MediaType.APPLICATION_JSON)
                      .content("""
                          {"startDate": "2026-12-27"}
                          """))
              .andExpect(status().isOk())
              .andExpect(jsonPath("$.lastStartDate", is("2026-12-27")))
              .andExpect(jsonPath("$.autoRolled", is(false)))
              .andExpect(jsonPath("$.dayOfCycle", is(4)))
              .andExpect(jsonPath("$.nextExpectedDate", is("2027-01-24")))
              .andExpect(jsonPath("$.upcomingDates[0]", is("2027-01-24")))
              .andExpect(jsonPath("$.upcomingDates[1]", is("2027-02-21")))
              .andReturn();
      long adjustedEntryId =
          mapper.readTree(adjustedRes.getResponse().getContentAsString())
              .get("entries")
              .get(0)
              .get("id")
              .asLong();

      // Correcting the confirmed start date by 1 day updates in place (no duplicate entry)
      mvc.perform(
              put("/api/v1/cycle/current-start")
                  .cookie(ownerCookie)
                  .contentType(MediaType.APPLICATION_JSON)
                  .content("""
                      {"startDate": "2026-12-26"}
                      """))
          .andExpect(status().isOk())
          .andExpect(jsonPath("$.lastStartDate", is("2026-12-26")))
          .andExpect(jsonPath("$.nextExpectedDate", is("2027-01-23")))
          .andExpect(jsonPath("$.entries", hasSize(2)));

      // Clean up second entry before 30-day quarter check
      mvc.perform(delete("/api/v1/cycle/entries/" + adjustedEntryId).cookie(ownerCookie))
          .andExpect(status().isOk());

      // Proportional quarters for 30-day cycle: day 8 is still week 1 orange, day 9 is week 2 green
      mvc.perform(
              put("/api/v1/cycle/settings")
                  .cookie(ownerCookie)
                  .contentType(MediaType.APPLICATION_JSON)
                  .content("""
                      {"cycleLengthDays": 30, "indicatorVisible": false}
                      """))
          .andExpect(status().isOk())
          .andExpect(jsonPath("$.cycleLengthDays", is(30)))
          .andExpect(jsonPath("$.indicatorVisible", is(false)));

      cycleTracker.setClockForTest(
          java.time.Clock.fixed(
              java.time.ZonedDateTime.of(2026, 12, 8, 10, 0, 0, 0, msk).toInstant(), msk));
      mvc.perform(get("/api/v1/cycle").cookie(ownerCookie))
          .andExpect(status().isOk())
          .andExpect(jsonPath("$.weekNumber", is(1)))
          .andExpect(jsonPath("$.color", is("orange")));

      cycleTracker.setClockForTest(
          java.time.Clock.fixed(
              java.time.ZonedDateTime.of(2026, 12, 9, 10, 0, 0, 0, msk).toInstant(), msk));
      mvc.perform(get("/api/v1/cycle").cookie(ownerCookie))
          .andExpect(status().isOk())
          .andExpect(jsonPath("$.weekNumber", is(2)))
          .andExpect(jsonPath("$.color", is("green")));

      // Cleanup
      mvc.perform(delete("/api/v1/cycle/entries/" + entryId).cookie(ownerCookie))
          .andExpect(status().isOk())
          .andExpect(jsonPath("$.color", is("none")));
      mvc.perform(
              put("/api/v1/cycle/settings")
                  .cookie(ownerCookie)
                  .contentType(MediaType.APPLICATION_JSON)
                  .content("""
                      {"cycleLengthDays": 28, "indicatorVisible": true}
                      """))
          .andExpect(status().isOk());
    } finally {
      cycleTracker.setClockForTest(null);
    }
  }
}
